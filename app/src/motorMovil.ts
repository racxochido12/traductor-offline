// Android: no hay API de Python. La interfaz habla directo con llama-server (127.0.0.1:8080).
import type { Idioma, Resultado, Salud } from "./api";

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
  const de = origen === "auto" ? detectarMovil(texto) : origen;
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
