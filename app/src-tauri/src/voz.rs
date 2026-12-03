//! Voz en Android con sherpa-onnx 1.13.8:
//! - Whisper small (int8): voz a texto.
//! - Kokoro multi-lang v1.0 (int8): texto a voz en es, en, fr, it, pt, ja, zh.
//! - Piper thorsten-high (int8): texto a voz en aleman.
//! Los modelos se cargan la primera vez que se usan.

use std::path::Path;
use std::sync::Mutex;

use sherpa_onnx::{GenerationConfig, OfflineRecognizer, OfflineRecognizerConfig, OfflineTts, OfflineTtsConfig};

const HILOS: i32 = 4;

#[derive(Default)]
pub struct Voz {
    reconocedor: Mutex<Option<OfflineRecognizer>>,
    /// (idioma cargado, motor de voz)
    tts: Mutex<Option<(String, OfflineTts)>>,
}

fn ruta(p: &Path) -> Option<String> {
    Some(p.to_string_lossy().to_string())
}

/// Voz de Kokoro (id del hablante) e idioma de espeak para cada idioma de la app.
fn voz_kokoro(idioma: &str) -> (i32, &'static str) {
    match idioma {
        "en" => (3, "en-us"),  // af_heart
        "es" => (28, "es"),    // ef_dora
        "fr" => (30, "fr"), // ff_siwis
        "it" => (35, "it"),    // if_sara
        "ja" => (37, "ja"),    // jf_alpha
        "pt" => (42, "pt-br"), // pf_dora
        "zh" => (45, "cmn"),   // zf_xiaobei
        _ => (3, "en-us"),
    }
}

fn config_tts(base: &Path, idioma: &str) -> (OfflineTtsConfig, i32) {
    let mut c = OfflineTtsConfig::default();
    c.max_num_sentences = 1;
    c.silence_scale = 0.2;
    c.model.num_threads = HILOS;
    c.model.provider = Some("cpu".into());
    if idioma == "de" {
        let d = base.join("vits-piper-de_DE-thorsten-high-int8");
        c.model.vits.model = ruta(&d.join("de_DE-thorsten-high.onnx"));
        c.model.vits.tokens = ruta(&d.join("tokens.txt"));
        c.model.vits.data_dir = ruta(&d.join("espeak-ng-data"));
        return (c, 0);
    }
    let d = base.join("kokoro-int8-multi-lang-v1_0");
    let (sid, lang) = voz_kokoro(idioma);
    c.model.kokoro.model = ruta(&d.join("model.int8.onnx"));
    c.model.kokoro.voices = ruta(&d.join("voices.bin"));
    c.model.kokoro.tokens = ruta(&d.join("tokens.txt"));
    c.model.kokoro.data_dir = ruta(&d.join("espeak-ng-data"));
    c.model.kokoro.dict_dir = ruta(&d.join("dict"));
    c.model.kokoro.lang = Some(lang.into());
    match idioma {
        "en" => c.model.kokoro.lexicon = ruta(&d.join("lexicon-us-en.txt")),
        "zh" => {
            c.model.kokoro.lexicon = Some(format!(
                "{},{}",
                d.join("lexicon-us-en.txt").to_string_lossy(),
                d.join("lexicon-zh.txt").to_string_lossy()
            ));
            c.rule_fsts = Some(format!(
                "{},{},{}",
                d.join("date-zh.fst").to_string_lossy(),
                d.join("phone-zh.fst").to_string_lossy(),
                d.join("number-zh.fst").to_string_lossy()
            ));
        }
        _ => {}
    }
    (c, sid)
}

/// Muestras f32 -> archivo WAV (PCM 16 bits, mono).
fn a_wav(muestras: &[f32], frecuencia: i32) -> Vec<u8> {
    let datos = (muestras.len() * 2) as u32;
    let mut v = Vec::with_capacity(44 + datos as usize);
    v.extend_from_slice(b"RIFF");
    v.extend_from_slice(&(36 + datos).to_le_bytes());
    v.extend_from_slice(b"WAVEfmt ");
    v.extend_from_slice(&16u32.to_le_bytes());
    v.extend_from_slice(&1u16.to_le_bytes()); // PCM
    v.extend_from_slice(&1u16.to_le_bytes()); // mono
    v.extend_from_slice(&(frecuencia as u32).to_le_bytes());
    v.extend_from_slice(&((frecuencia as u32) * 2).to_le_bytes());
    v.extend_from_slice(&2u16.to_le_bytes());
    v.extend_from_slice(&16u16.to_le_bytes());
    v.extend_from_slice(b"data");
    v.extend_from_slice(&datos.to_le_bytes());
    for &s in muestras {
        v.extend_from_slice(&((s.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes());
    }
    v
}

impl Voz {
    /// Audio PCM mono de 16 kHz -> texto (Whisper detecta el idioma solo).
    pub fn transcribir(&self, base: &Path, muestras: &[f32]) -> Result<String, String> {
        let mut g = self.reconocedor.lock().map_err(|e| e.to_string())?;
        if g.is_none() {
            let d = base.join("sherpa-onnx-whisper-small");
            let mut c = OfflineRecognizerConfig::default();
            c.model_config.whisper.encoder = ruta(&d.join("small-encoder.int8.onnx"));
            c.model_config.whisper.decoder = ruta(&d.join("small-decoder.int8.onnx"));
            c.model_config.whisper.task = Some("transcribe".into());
            c.model_config.whisper.tail_paddings = -1;
            c.model_config.tokens = ruta(&d.join("small-tokens.txt"));
            c.model_config.num_threads = HILOS;
            c.model_config.provider = Some("cpu".into());
            let r = OfflineRecognizer::create(&c).ok_or_else(|| format!("No se pudo cargar Whisper desde {}", d.display()))?;
            *g = Some(r);
        }
        let r = g.as_ref().unwrap();
        let s = r.create_stream();
        s.accept_waveform(16000, muestras);
        r.decode(&s);
        Ok(s.get_result().map(|x| x.text.trim().to_string()).unwrap_or_default())
    }

    /// Texto -> WAV. Carga el motor del idioma pedido (Kokoro, o Piper para aleman).
    pub fn hablar(&self, base: &Path, texto: &str, idioma: &str, velocidad: f32) -> Result<Vec<u8>, String> {
        let mut g = self.tts.lock().map_err(|e| e.to_string())?;
        let (config, sid) = config_tts(base, idioma);
        if g.as_ref().map(|(k, _)| k != idioma).unwrap_or(true) {
            *g = None; // libera el motor anterior antes de cargar otro
            let t = OfflineTts::create(&config).ok_or_else(|| format!("No se pudo cargar la voz para '{idioma}'"))?;
            *g = Some((idioma.to_string(), t));
        }
        let (_, tts) = g.as_ref().unwrap();
        let texto_tts = if idioma == "ja" { crate::kana::a_kana(&texto) } else { texto.to_string() };
        let opciones = GenerationConfig { sid, speed: velocidad, ..Default::default() };
        let audio = tts
            .generate_with_config(&texto_tts, &opciones, None::<fn(&[f32], f32) -> bool>)
            .ok_or("No se pudo generar el audio")?;
        Ok(a_wav(audio.samples(), audio.sample_rate()))
    }
}
