import type { Entrada, ResultadoOcr } from "./api";
// Android: no hay API de Python. La interfaz habla directo con llama-server (127.0.0.1:8080).
import { invoke } from "@tauri-apps/api/core";
import type { Idioma, Resultado, Salud, Transcripcion } from "./api";

export const esAndroid = /Android/i.test(navigator.userAgent);
const MOTOR = "http://127.0.0.1:8080";

export const IDIOMAS_MOVIL: Idioma[] = [
  { codigo: "es", nombre: "Español" },
  { codigo: "en", nombre: "Inglés" },
  { codigo: "de", nombre: "Alemán" },
  { codigo: "fr", nombre: "Francés" },
  { codigo: "it", nombre: "Italiano" },
  { codigo: "ja", nombre: "Japonés" },
  { codigo: "zh", nombre: "Chino" },
  { codigo: "pt", nombre: "Portugués" },
];

export async function saludMovil(): Promise<Salud> {
  const r = await fetch(`${MOTOR}/health`);
  return { api: "ok", motor_traduccion: r.ok ? "ok" : "cargando" };
}

// Deteccion ligera (provisional): escritura para ja/zh y palabras frecuentes para los idiomas latinos.
const PALABRAS: Record<string, string[]> = {
  es: ["el", "los", "las", "y", "es", "está", "una", "por", "para", "con", "muy", "pero", "hola", "gracias", "qué", "cómo", "dónde", "yo", "tengo", "mañana"],
  en: ["the", "and", "is", "are", "you", "to", "of", "it", "that", "this", "for", "with", "not", "have", "hello", "thanks", "what", "how", "where", "i"],
  de: ["der", "die", "das", "und", "ist", "nicht", "ich", "sie", "ein", "eine", "zu", "mit", "auf", "für", "danke", "hallo", "wie", "was", "wo", "bitte"],
  fr: ["le", "les", "et", "est", "je", "vous", "pas", "une", "des", "du", "pour", "avec", "bonjour", "merci", "comment", "ce", "où", "nous", "très", "suis"],
  it: ["il", "lo", "gli", "e", "è", "che", "non", "di", "per", "sono", "ciao", "grazie", "come", "questo", "dove", "molto", "buongiorno", "io", "della", "anche"],
  pt: ["o", "os", "é", "não", "um", "uma", "do", "da", "você", "olá", "obrigado", "obrigada", "isso", "onde", "muito", "bom", "dia", "eu", "tenho", "também"],
};

export function detectarMovil(texto: string): string {
  if (/[\u3040-\u30ff]/.test(texto)) return "ja";
  if (/[\u4e00-\u9fff]/.test(texto)) return "zh";
  const palabras = texto.toLowerCase().match(/\p{L}+/gu) ?? [];
  const puntos: Record<string, number> = {};
  for (const [codigo, lista] of Object.entries(PALABRAS)) {
    const conjunto = new Set(lista);
    puntos[codigo] = palabras.filter((p) => conjunto.has(p)).length;
  }
  if (/[ñ¿¡]/.test(texto)) puntos.es += 3;
  if (/[äöüß]/.test(texto)) puntos.de += 3;
  if (/[ãõ]/.test(texto)) puntos.pt += 3;
  if (/[çœ]|\b(l'|d'|qu')/.test(texto)) puntos.fr += 2;
  return Object.entries(puntos).sort((a, b) => b[1] - a[1])[0][0];
}

export async function traducirMovil(
  texto: string,
  origen: string,
  destino: string,
  signal?: AbortSignal,
  onParcial?: (t: string) => void,
): Promise<Resultado> {
  const de = origen === "auto" ? await detectarIdiomaMovil(texto) : origen;
  if (de === destino) return { traduccion: texto, origen: de, destino, ms: 0 };
  const inicio = performance.now();
  const r = await fetch(`${MOTOR}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      messages: [{ role: "user", content: texto }],
      chat_template_kwargs: { source_lang_code: de, target_lang_code: destino },
      temperature: 0,
      max_tokens: 1024,
      stream: true,
    }),
  });
  if (!r.ok || !r.body) {
    throw new Error(r.status === 503 ? "El motor está cargando el modelo, espera unos segundos" : `Error del motor (${r.status})`);
  }
  const lector = r.body.getReader();
  const decodificador = new TextDecoder();
  let resto = "";
  let acumulado = "";
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    resto += decodificador.decode(value, { stream: true });
    const lineas = resto.split("\n");
    resto = lineas.pop() ?? "";
    for (const linea of lineas) {
      const t = linea.trim();
      if (!t.startsWith("data:")) continue;
      const dato = t.slice(5).trim();
      if (dato === "[DONE]") continue;
      try {
        const pedazo = JSON.parse(dato).choices?.[0]?.delta?.content;
        if (pedazo) {
          acumulado += pedazo;
          onParcial?.(acumulado);
        }
      } catch {
        /* linea incompleta: llega en el siguiente bloque */
      }
    }
  }
  return { traduccion: acumulado.trim(), origen: de, destino, ms: Math.round(performance.now() - inicio) };
}

// --- Voz en Android (Rust + sherpa-onnx) ---

/// Convierte la grabacion (webm/opus) a PCM mono de 16 kHz, el formato que usa Whisper.
async function aPcm16k(audio: Blob): Promise<Int16Array> {
  const ctx = new AudioContext();
  const datos = await ctx.decodeAudioData(await audio.arrayBuffer());
  await ctx.close();
  const offline = new OfflineAudioContext(1, Math.ceil(datos.duration * 16000), 16000);
  const fuente = offline.createBufferSource();
  fuente.buffer = datos;
  fuente.connect(offline.destination);
  fuente.start();
  const f = (await offline.startRendering()).getChannelData(0);
  const pcm = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) pcm[i] = Math.max(-1, Math.min(1, f[i])) * 32767;
  return pcm;
}

export async function transcribirMovil(audio: Blob): Promise<Transcripcion> {
  const inicio = performance.now();
  const pcm = await aPcm16k(audio);
  const texto = await invoke<string>("transcribir_movil", { muestras: Array.from(pcm) });
  return { texto, idioma: "", probabilidad: 0, ms: Math.round(performance.now() - inicio) };
}

export async function hablarMovil(texto: string, idioma: string): Promise<Blob> {
  const wav = await invoke<ArrayBuffer>("hablar_movil", { texto, idioma, velocidad: 1 });
  return new Blob([wav], { type: "audio/wav" });
}

// ---------- OCR en Android (ML Kit, sin internet) ----------
async function aBase64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) {
    s += String.fromCharCode(...Array.from(buf.subarray(i, i + 0x8000)));
  }
  return btoa(s);
}

export async function leerImagenMovil(imagen: Blob, idioma: string): Promise<ResultadoOcr> {
  const base64 = await aBase64(imagen);
  const r = await invoke<{ texto: string; modelo: string; ms: number }>(
    "leer_imagen_movil",
    { imagen: base64, idioma },
  );
  return { texto: r.texto, modelo_ocr: r.modelo, confianza: -1, ms: r.ms };
}
// ---------- Historial en Android (localStorage del WebView, sin API) ----------
const CLAVE_HIST = "historial_v1";
const LIMITE_NORMALES = 1000;
const ahora = () => Math.floor(Date.now() / 1000);

function leerHist(): Entrada[] {
  try {
    return JSON.parse(localStorage.getItem(CLAVE_HIST) ?? "[]") as Entrada[];
  } catch {
    return [];
  }
}

function escribirHist(lista: Entrada[]) {
  const favs = lista.filter((e) => e.favorito);
  const normales = lista
    .filter((e) => !e.favorito)
    .sort((a, b) => b.actualizado - a.actualizado)
    .slice(0, LIMITE_NORMALES);
  localStorage.setItem(CLAVE_HIST, JSON.stringify([...favs, ...normales]));
}

export const historialMovil = {
  async guardar(texto: string, traduccion: string, origen: string, destino: string): Promise<Entrada> {
    const lista = leerHist();
    const t = ahora();
    let e = lista.find((x) => x.texto === texto && x.destino === destino);
    if (e) {
      e.traduccion = traduccion;
      e.origen = origen;
      e.actualizado = t;
    } else {
      const id = lista.reduce((m, x) => Math.max(m, x.id), 0) + 1;
      e = { id, texto, traduccion, origen, destino, favorito: 0, creado: t, actualizado: t };
      lista.push(e);
    }
    escribirHist(lista);
    return { ...e };
  },

  async ver(buscar = "", favoritos = false): Promise<Entrada[]> {
    const q = buscar.trim().toLowerCase();
    return leerHist()
      .filter((e) => !favoritos || e.favorito)
      .filter((e) => !q || e.texto.toLowerCase().includes(q) || e.traduccion.toLowerCase().includes(q))
      .sort((a, b) => b.actualizado - a.actualizado)
      .slice(0, 200);
  },

  async favorito(id: number, favorito: boolean): Promise<Entrada> {
    const lista = leerHist();
    const e = lista.find((x) => x.id === id);
    if (!e) throw new Error("No existe esa entrada del historial");
    e.favorito = favorito ? 1 : 0;
    escribirHist(lista);
    return { ...e };
  },

  async borrar(id: number): Promise<{ ok: boolean }> {
    const lista = leerHist();
    const resto = lista.filter((x) => x.id !== id);
    escribirHist(resto);
    return { ok: resto.length < lista.length };
  },

  async limpiar(): Promise<{ borrados: number }> {
    const lista = leerHist();
    const favs = lista.filter((x) => x.favorito);
    escribirHist(favs);
    return { borrados: lista.length - favs.length };
  },
};
// ---------- Deteccion de idioma con ML Kit (sin internet) ----------
export async function detectarIdiomaMovil(texto: string): Promise<string> {
  if (/[\u3040-\u30ff]/.test(texto)) return "ja"; // kana: japones seguro
  try {
    const r = await invoke<{ idioma: string; confianza: number }>("detectar_idioma_movil", { texto });
    if (r.idioma) return r.idioma;
  } catch {
    // si ML Kit falla, se usa el detector ligero
  }
  return detectarMovil(texto);
}
// ---------- Galeria desde el plugin (Android) ----------
export async function elegirYLeerImagenMovil(idioma: string): Promise<ResultadoOcr | null> {
  try {
    const r = await invoke<{ texto: string; modelo: string; ms: number }>("elegir_imagen_movil", { idioma });
    return { texto: r.texto, modelo_ocr: r.modelo, confianza: -1, ms: r.ms };
  } catch (e) {
    if (String(e).includes("CANCELADO")) return null;
    throw new Error(String(e));
  }
}