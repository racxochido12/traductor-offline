// Convierte texto japones (con kanji) a su pronunciacion en katakana para la voz.
use std::sync::{Mutex, OnceLock};
use lindera::dictionary::load_dictionary;
use lindera::mode::Mode;
use lindera::segmenter::Segmenter;
use lindera::tokenizer::Tokenizer;

static TOKENIZADOR: OnceLock<Option<Mutex<Tokenizer>>> = OnceLock::new();

// Pone un espacio donde el texto cambia entre letras latinas (Android, OCR...) y japones.
// Sin esto espeak-ng ve una sola "palabra" mezclada y la deletrea ("Japanese letter").
fn separar_latinas(texto: &str) -> String {
    let mut salida = String::new();
    let mut anterior: Option<bool> = None; // Some(true) = latina, Some(false) = japones
    for c in texto.chars() {
        if c.is_whitespace() || c.is_ascii_punctuation() {
            anterior = None;
            salida.push(c);
            continue;
        }
        let latina = c.is_ascii_alphanumeric();
        if let Some(a) = anterior {
            if a != latina {
                salida.push(' ');
            }
        }
        anterior = Some(latina);
        salida.push(c);
    }
    salida
}

// Signos que espeak-ng no sabe leer: punto medio y variantes.
fn limpiar(texto: &str) -> String {
    let sin_puntos = texto.replace(['\u{30FB}', '\u{FF65}', '\u{30A0}', '\u{30FD}', '\u{30FE}'], " ");
    separar_latinas(&sin_puntos)
}

pub fn a_kana(texto: &str) -> String {
    let tk = TOKENIZADOR.get_or_init(|| {
        load_dictionary("embedded://ipadic")
            .ok()
            .map(|d| Mutex::new(Tokenizer::new(Segmenter::new(Mode::Normal, d, None))))
    });
    let Some(tk) = tk else { return limpiar(texto) };
    let Ok(tk) = tk.lock() else { return limpiar(texto) };
    let Ok(mut tokens) = tk.tokenize(texto) else { return limpiar(texto) };
    let mut salida = String::new();
    for t in tokens.iter_mut() {
        let superficie = t.surface.as_ref().to_string();
        let det = t.details();
        // 8 = pronunciacion (ワ, トーキョー), 7 = lectura; si no hay, se deja la palabra original
        let lectura = [8usize, 7]
            .iter()
            .filter_map(|&i| det.get(i).map(|s| s.to_string()))
            .find(|s| !s.is_empty() && s.as_str() != "*")
            .unwrap_or(superficie);
        salida.push_str(&lectura);
    }
    limpiar(&salida)
}