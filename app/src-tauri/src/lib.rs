//! Traductor Offline: arranca el motor (llama-server) y la API (api.exe) en segundo plano
//! y los cierra al salir. En modo desarrollo no arranca nada (se usan las ventanas de PowerShell).

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, RunEvent, State};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const MODELO_TRADUCCION: &str = "translategemma-12b-it.Q4_K_M.gguf";
const REQUERIDOS: [&str; 4] = [MODELO_TRADUCCION, "whisper-large-v3-turbo", "tts", "tessdata"];

#[derive(Default)]
struct Servicios {
    procesos: Mutex<Vec<Child>>,
    estado: Mutex<String>,
}

fn dir_datos() -> PathBuf {
    PathBuf::from(std::env::var("APPDATA").unwrap_or_else(|_| ".".into())).join("TraductorOffline")
}

fn ruta_ajustes() -> PathBuf {
    dir_datos().join("ajustes.json")
}

/// Lo que le falta a una carpeta para ser la carpeta de modelos.
fn faltantes(dir: &Path) -> Vec<&'static str> {
    REQUERIDOS.iter().copied().filter(|n| !dir.join(n).exists()).collect()
}

/// Busca la carpeta de modelos: variable de entorno, carpeta portatil junto al .exe, o ajustes.json.
fn buscar_modelos() -> Option<PathBuf> {
    let mut candidatos: Vec<PathBuf> = Vec::new();
    if let Ok(v) = std::env::var("TRADUCTOR_MODELOS") {
        candidatos.push(PathBuf::from(v));
    }
    if let Some(dir_exe) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)) {
        candidatos.push(dir_exe.join("models"));
    }
    if let Ok(txt) = fs::read_to_string(ruta_ajustes()) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&txt) {
            if let Some(r) = v.get("carpeta_modelos").and_then(|x| x.as_str()) {
                candidatos.push(PathBuf::from(r));
            }
        }
    }
    candidatos.into_iter().find(|c| faltantes(c).is_empty())
}

fn lanzar(exe: &Path, args: &[String], envs: &[(&str, String)], log: &str) -> Result<Child, String> {
    let dir_logs = dir_datos().join("logs");
    fs::create_dir_all(&dir_logs).map_err(|e| e.to_string())?;
    let salida = fs::File::create(dir_logs.join(log)).map_err(|e| e.to_string())?;
    let errores = salida.try_clone().map_err(|e| e.to_string())?;
    let mut cmd = Command::new(exe);
    cmd.args(args).stdout(Stdio::from(salida)).stderr(Stdio::from(errores));
    if let Some(d) = exe.parent() {
        cmd.current_dir(d);
    }
    for (k, v) in envs {
        cmd.env(k, v);
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.spawn().map_err(|e| format!("No se pudo iniciar {}: {e}", exe.display()))
}

fn iniciar_servicios(app: &AppHandle, modelos: &Path) -> Result<(), String> {
    let rec = app.path().resource_dir().map_err(|e| e.to_string())?;
    let llama_dir = rec.join("engines").join("llama");
    let texto = |p: PathBuf| p.to_string_lossy().to_string();

    let mut args_llama: Vec<String> = vec!["-m".into(), texto(modelos.join(MODELO_TRADUCCION))];
    args_llama.extend(
        ["-ngl", "99", "-c", "4096", "-np", "1", "-fa", "on", "-ctk", "q8_0", "-ctv", "q8_0", "--host", "127.0.0.1", "--port", "8080"]
            .iter()
            .map(|s| s.to_string()),
    );
    let llama = lanzar(&llama_dir.join("llama-server.exe"), &args_llama, &[], "motor.log")?;

    // Portatil: backend\api junto al .exe. Instalador: carpeta "api" dentro de la carpeta de modelos.
    let api_interna = rec.join("backend").join("api").join("api.exe");
    let api_exe = if api_interna.is_file() { api_interna } else { modelos.join("api").join("api.exe") };
    if !api_exe.is_file() {
        return Err(format!("No se encontro api.exe. Copia la carpeta \"api\" dentro de {}", modelos.display()));
    }
    let api = lanzar(
        &api_exe,
        &[],
        &[
            ("TRADUCTOR_MODELOS", texto(modelos.to_path_buf())),
            ("TRADUCTOR_TESSERACT", texto(rec.join("engines").join("tesseract").join("tesseract.exe"))),
            ("TRADUCTOR_LLAMA_DIR", texto(llama_dir.clone())),
            ("TRADUCTOR_PUERTO_API", "8765".into()),
        ],
        "api.log",
    )?;

    let estado = app.state::<Servicios>();
    let mut procesos = estado.procesos.lock().unwrap();
    procesos.push(llama);
    procesos.push(api);
    Ok(())
}

fn detener_servicios(app: &AppHandle) {
    let estado = app.state::<Servicios>();
    let mut procesos = estado.procesos.lock().unwrap();
    for p in procesos.iter_mut() {
        let _ = p.kill();
    }
    procesos.clear();
}

#[tauri::command]
fn estado_servicios(s: State<Servicios>) -> String {
    s.estado.lock().unwrap().clone()
}

#[tauri::command]
fn configurar_modelos(app: AppHandle, s: State<Servicios>, ruta: String) -> Result<String, String> {
    let dir = PathBuf::from(ruta.trim());
    let faltan = faltantes(&dir);
    if !faltan.is_empty() {
        return Err(format!("En esa carpeta faltan: {}", faltan.join(", ")));
    }
    fs::create_dir_all(dir_datos()).map_err(|e| e.to_string())?;
    let ajustes = serde_json::json!({ "carpeta_modelos": dir.to_string_lossy() });
    fs::write(ruta_ajustes(), ajustes.to_string()).map_err(|e| e.to_string())?;
    if cfg!(debug_assertions) {
        return Ok("guardado (modo desarrollo: los servicios se inician a mano)".into());
    }
    iniciar_servicios(&app, &dir)?;
    *s.estado.lock().unwrap() = "iniciados".into();
    Ok("iniciados".into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(Servicios::default())
        .setup(|app| {
            let estado = if cfg!(debug_assertions) {
                "desarrollo".to_string()
            } else {
                match buscar_modelos() {
                    Some(m) => match iniciar_servicios(app.handle(), &m) {
                        Ok(()) => "iniciados".to_string(),
                        Err(e) => format!("error: {e}"),
                    },
                    None => "sin_modelos".to_string(),
                }
            };
            *app.state::<Servicios>().estado.lock().unwrap() = estado;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![estado_servicios, configurar_modelos])
        .build(tauri::generate_context!())
        .expect("error al iniciar Traductor Offline")
        .run(|app, evento| {
            if let RunEvent::Exit = evento {
                detener_servicios(app);
            }
        });
}
