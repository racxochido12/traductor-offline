//! Traductor Offline
//! - Windows: arranca el motor (llama-server) y la API (api.exe) ocultos y los cierra al salir.
//! - Android: arranca llama-server (empaquetado como libllama_server.so) con TranslateGemma 4B.
//! En modo desarrollo de Windows no arranca nada (se usan las ventanas de PowerShell).

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, RunEvent, State};

#[cfg(target_os = "android")]
mod voz;
#[cfg(target_os = "android")]
mod kana;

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

/// Lo que le falta a una carpeta para ser la carpeta de modelos (Windows).
fn faltantes(dir: &Path) -> Vec<&'static str> {
    REQUERIDOS.iter().copied().filter(|n| !dir.join(n).exists()).collect()
}

/// Busca la carpeta de modelos: variable de entorno, carpeta portatil junto al .exe, o ajustes.json.
#[allow(dead_code)]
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

fn lanzar(exe: &Path, args: &[String], envs: &[(&str, String)], dir_logs: &Path, log: &str) -> Result<Child, String> {
    fs::create_dir_all(dir_logs).map_err(|e| e.to_string())?;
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

fn texto(p: &Path) -> String {
    p.to_string_lossy().to_string()
}

#[allow(dead_code)]
fn iniciar_servicios(app: &AppHandle, modelos: &Path) -> Result<(), String> {
    let rec = app.path().resource_dir().map_err(|e| e.to_string())?;
    let llama_dir = rec.join("engines").join("llama");
    let logs = dir_datos().join("logs");

    let mut args_llama: Vec<String> = vec!["-m".into(), texto(&modelos.join(MODELO_TRADUCCION))];
    args_llama.extend(
        ["-ngl", "99", "-c", "4096", "-np", "1", "-fa", "on", "-ctk", "q8_0", "-ctv", "q8_0", "--host", "127.0.0.1", "--port", "8080"]
            .iter()
            .map(|s| s.to_string()),
    );
    let llama = lanzar(&llama_dir.join("llama-server.exe"), &args_llama, &[], &logs, "motor.log")?;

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
            ("TRADUCTOR_MODELOS", texto(modelos)),
            ("TRADUCTOR_TESSERACT", texto(&rec.join("engines").join("tesseract").join("tesseract.exe"))),
            ("TRADUCTOR_LLAMA_DIR", texto(&llama_dir)),
            ("TRADUCTOR_PUERTO_API", "8765".into()),
        ],
        &logs,
        "api.log",
    )?;

    let estado = app.state::<Servicios>();
    let mut procesos = estado.procesos.lock().unwrap();
    procesos.push(llama);
    procesos.push(api);
    Ok(())
}

/// Android: llama-server empaquetado en el APK + TranslateGemma 4B en la memoria del telefono.
#[cfg(target_os = "android")]
mod movil {
    use super::*;

    pub const MODELO_MOVIL: &str = "translategemma-4b-it.Q4_K_M.gguf";
    const PAQUETE: &str = "com.armando.traductoroffline";

    /// Carpeta de modelos: memoria interna privada de la app (files/models).
    pub fn dir_modelos() -> PathBuf {
        PathBuf::from(format!("/data/user/0/{PAQUETE}/files/models"))
    }

    /// Carpeta donde Android extrajo las .so del APK (la misma que libapp_lib.so).
    fn dir_librerias() -> Result<PathBuf, String> {
        let maps = fs::read_to_string("/proc/self/maps").map_err(|e| e.to_string())?;
        maps.lines()
            .filter_map(|l| l.split_whitespace().last())
            .find(|p| p.ends_with("/libapp_lib.so"))
            .and_then(|p| Path::new(p).parent().map(Path::to_path_buf))
            .ok_or_else(|| "No se encontro la carpeta de librerias nativas".to_string())
    }

    fn motor_ya_activo() -> bool {
        std::net::TcpStream::connect_timeout(&"127.0.0.1:8080".parse().unwrap(), std::time::Duration::from_millis(300)).is_ok()
    }

    pub fn iniciar_motor(app: &AppHandle) -> Result<(), String> {
        if motor_ya_activo() {
            return Ok(());
        }
        let libs = dir_librerias()?;
        let exe = libs.join("libllama_server.so");
        if !exe.is_file() {
            return Err(format!("No se encontro el motor en {}", libs.display()));
        }
        let modelo = dir_modelos().join(MODELO_MOVIL);
        if !modelo.is_file() {
            return Err(format!("Falta el modelo {} en {}", MODELO_MOVIL, dir_modelos().display()));
        }
        let logs = app.path().app_data_dir().map_err(|e| e.to_string())?.join("logs");
        let mut args: Vec<String> = vec!["-m".into(), texto(&modelo)];
        args.extend(
            ["-t", "4", "-c", "2048", "-np", "1", "-fa", "on", "-ctk", "q8_0", "-ctv", "q8_0", "--host", "127.0.0.1", "--port", "8080"]
                .iter()
                .map(|s| s.to_string()),
        );
        let hijo = lanzar(&exe, &args, &[("LD_LIBRARY_PATH", texto(&libs))], &logs, "motor.log")?;
        app.state::<Servicios>().procesos.lock().unwrap().push(hijo);
        Ok(())
    }
}

fn detener_servicios(app: &AppHandle) {
    let estado = app.state::<Servicios>();
    let mut procesos = estado.procesos.lock().unwrap();
    for p in procesos.iter_mut() {
        let _ = p.kill();
    }
    procesos.clear();
}

/// Estado inicial al abrir la app.
#[cfg(target_os = "android")]
fn estado_inicial(app: &AppHandle) -> String {
    if !movil::dir_modelos().join(movil::MODELO_MOVIL).is_file() {
        return "sin_modelos".to_string();
    }
    match movil::iniciar_motor(app) {
        Ok(()) => "movil".to_string(),
        Err(e) => format!("error: {e}"),
    }
}

#[cfg(not(target_os = "android"))]
fn estado_inicial(app: &AppHandle) -> String {
    if cfg!(debug_assertions) {
        return "desarrollo".to_string();
    }
    match buscar_modelos() {
        Some(m) => match iniciar_servicios(app, &m) {
            Ok(()) => "iniciados".to_string(),
            Err(e) => format!("error: {e}"),
        },
        None => "sin_modelos".to_string(),
    }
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

/// Android: audio PCM de 16 kHz (enteros de 16 bits) -> texto con Whisper.
#[tauri::command]
async fn transcribir_movil(app: AppHandle, muestras: Vec<i16>) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let f: Vec<f32> = muestras.iter().map(|&s| s as f32 / 32768.0).collect();
            app.state::<voz::Voz>().transcribir(&movil::dir_modelos().join("voz"), &f)
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, muestras);
        Err("Solo disponible en Android".into())
    }
}

/// Android: texto -> audio WAV con Kokoro (o Piper para aleman).
#[tauri::command]
async fn hablar_movil(app: AppHandle, texto: String, idioma: String, velocidad: Option<f32>) -> Result<tauri::ipc::Response, String> {
    #[cfg(target_os = "android")]
    {
        let wav = tauri::async_runtime::spawn_blocking(move || {
            app.state::<voz::Voz>().hablar(&movil::dir_modelos().join("voz"), &texto, &idioma, velocidad.unwrap_or(1.0))
        })
        .await
        .map_err(|e| e.to_string())??;
        Ok(tauri::ipc::Response::new(wav))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, texto, idioma, velocidad);
        Err("Solo disponible en Android".into())
    }
}

// ---------- OCR en Android (plugin Kotlin OcrPlugin con ML Kit) ----------
#[cfg(target_os = "android")]
struct OcrMovil(tauri::plugin::PluginHandle<tauri::Wry>);

fn plugin_ocr() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("ocr")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let h = _api.register_android_plugin("com.armando.traductoroffline", "OcrPlugin")?;
                _app.manage(OcrMovil(h));
            }
            Ok(())
        })
        .build()
}

#[derive(serde::Serialize, serde::Deserialize)]
struct OcrRespuesta {
    texto: String,
    modelo: String,
    ms: u64,
}

#[tauri::command]
async fn leer_imagen_movil(
    app: tauri::AppHandle,
    imagen: String,
    idioma: String,
) -> Result<OcrRespuesta, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let h = app.state::<OcrMovil>().0.clone();
        let datos = serde_json::json!({ "imagen": imagen, "idioma": idioma });
        return tauri::async_runtime::spawn_blocking(move || {
            h.run_mobile_plugin::<OcrRespuesta>("leer", datos)
                .map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, imagen, idioma);
        Err("Solo disponible en Android".into())
    }
}
#[derive(serde::Serialize, serde::Deserialize)]
struct Deteccion {
    idioma: String,
    confianza: f64,
}

#[tauri::command]
async fn detectar_idioma_movil(app: tauri::AppHandle, texto: String) -> Result<Deteccion, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let h = app.state::<OcrMovil>().0.clone();
        let datos = serde_json::json!({ "texto": texto });
        return tauri::async_runtime::spawn_blocking(move || {
            h.run_mobile_plugin::<Deteccion>("detectar", datos)
                .map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, texto);
        Err("Solo disponible en Android".into())
    }
}
#[derive(serde::Serialize, serde::Deserialize)]
struct Importe {
    archivos: u64,
    mb: f64,
}

/// Android: el usuario elige la carpeta models-android y se copia a la memoria interna.
#[tauri::command]
async fn importar_modelos_movil(app: tauri::AppHandle) -> Result<Importe, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let h = app.state::<OcrMovil>().0.clone();
        return tauri::async_runtime::spawn_blocking(move || {
            h.run_mobile_plugin::<Importe>("importarModelos", serde_json::json!({}))
                .map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("Solo disponible en Android".into())
    }
}

/// Android: arranca el motor despues de importar los modelos.
#[tauri::command]
async fn iniciar_motor_movil(app: tauri::AppHandle) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        movil::iniciar_motor(&app)?;
        return Ok("movil".into());
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("Solo disponible en Android".into())
    }
}
/// Android: el plugin abre la galeria y lee la imagen con ML Kit.
#[tauri::command]
async fn elegir_imagen_movil(app: tauri::AppHandle, idioma: String) -> Result<OcrRespuesta, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let h = app.state::<OcrMovil>().0.clone();
        let datos = serde_json::json!({ "idioma": idioma });
        return tauri::async_runtime::spawn_blocking(move || {
            h.run_mobile_plugin::<OcrRespuesta>("elegirImagen", datos)
                .map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, idioma);
        Err("Solo disponible en Android".into())
    }
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(plugin_ocr())
        .manage(Servicios::default())
        .setup(|app| {
            #[cfg(target_os = "android")]
            app.manage(voz::Voz::default());
            let estado = estado_inicial(app.handle());
            *app.state::<Servicios>().estado.lock().unwrap() = estado;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![estado_servicios, configurar_modelos, transcribir_movil, hablar_movil, leer_imagen_movil, detectar_idioma_movil, importar_modelos_movil, iniciar_motor_movil, elegir_imagen_movil])
        .build(tauri::generate_context!())
        .expect("error al iniciar Traductor Offline")
        .run(|app, evento| {
            if let RunEvent::Exit = evento {
                detener_servicios(app);
            }
        });
}
