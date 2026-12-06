import { esAndroid, hablarMovil, leerImagenMovil, historialMovil, IDIOMAS_MOVIL, saludMovil, transcribirMovil, traducirMovil } from "./motorMovil";
export const API = "http://127.0.0.1:8765";

export type Idioma = { codigo: string; nombre: string };
export type Resultado = { traduccion: string; origen: string; destino: string; ms: number };
export type Salud = { api: string; motor_traduccion: string };

async function pedir<T>(ruta: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${API}${ruta}`, init);
  if (!r.ok) {
    let detalle = `Error ${r.status}`;
    try {
      const j = await r.json();
      if (j?.detail) detalle = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
    } catch {
      /* respuesta sin cuerpo JSON */
    }
    throw new Error(detalle);
  }
  return r.json() as Promise<T>;
}

export const obtenerIdiomas = () => (esAndroid ? Promise.resolve(IDIOMAS_MOVIL) : pedir<{ idiomas: Idioma[] }>("/idiomas").then((r) => r.idiomas));
export const obtenerSalud = () => (esAndroid ? saludMovil() : pedir<Salud>("/health"));

export function traducir(texto: string, origen: string, destino: string, signal?: AbortSignal, onParcial?: (t: string) => void) {
  if (esAndroid) return traducirMovil(texto, origen, destino, signal, onParcial);
  return pedir<Resultado>("/traducir", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ texto, origen, destino }),
    signal,
  });
}

export type Transcripcion = { texto: string; idioma: string; probabilidad: number; ms: number };

export function transcribir(audio: Blob, idioma: string) {
  if (esAndroid) return transcribirMovil(audio);
  const datos = new FormData();
  datos.append("audio", audio, "grabacion.webm");
  datos.append("idioma", idioma);
  return pedir<Transcripcion>("/transcribir", { method: "POST", body: datos });
}

export async function hablar(texto: string, idioma: string): Promise<Blob> {
  if (esAndroid) return hablarMovil(texto, idioma);
  const r = await fetch(`${API}/hablar`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ texto, idioma }),
  });
  if (!r.ok) {
    let detalle = `Error ${r.status}`;
    try {
      const j = await r.json();
      if (j?.detail) detalle = String(j.detail);
    } catch {
      /* sin cuerpo JSON */
    }
    throw new Error(detalle);
  }
  return r.blob();
}

export type ResultadoOcr = { texto: string; modelo_ocr: string; confianza: number; ms: number };

export function leerImagen(imagen: Blob, idioma: string, nombre = "imagen.png") {
  if (esAndroid) return leerImagenMovil(imagen, idioma);
  const datos = new FormData();
  datos.append("imagen", imagen, nombre);
  datos.append("idioma", idioma);
  return pedir<ResultadoOcr>("/ocr", { method: "POST", body: datos });
}


export type Entrada = {
  id: number;
  texto: string;
  traduccion: string;
  origen: string;
  destino: string;
  favorito: number;
  creado: number;
  actualizado: number;
};

const json = (metodo: string, datos: unknown): RequestInit => ({
  method: metodo,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(datos),
});

const guardarHistorialApi = (texto: string, traduccion: string, origen: string, destino: string) =>
  pedir<Entrada>("/historial", json("POST", { texto, traduccion, origen, destino }));

const verHistorialApi = (buscar = "", favoritos = false) =>
  pedir<{ elementos: Entrada[] }>(
    `/historial?limite=200&favoritos=${favoritos}&buscar=${encodeURIComponent(buscar)}`,
  ).then((r) => r.elementos);

const marcarFavoritoApi = (id: number, favorito: boolean) =>
  pedir<Entrada>(`/historial/${id}/favorito`, json("PUT", { favorito }));

const borrarEntradaApi = (id: number) => pedir<{ ok: boolean }>(`/historial/${id}`, { method: "DELETE" });

const limpiarHistorialApi = () => pedir<{ borrados: number }>("/historial", { method: "DELETE" });



// En Android el historial vive en el telefono (localStorage); en la PC, en la API (SQLite).
export const guardarHistorial = (texto: string, traduccion: string, origen: string, destino: string) =>
  esAndroid
    ? historialMovil.guardar(texto, traduccion, origen, destino)
    : guardarHistorialApi(texto, traduccion, origen, destino);

export const verHistorial = (buscar = "", favoritos = false) =>
  esAndroid ? historialMovil.ver(buscar, favoritos) : verHistorialApi(buscar, favoritos);

export const marcarFavorito = (id: number, favorito: boolean) =>
  esAndroid ? historialMovil.favorito(id, favorito) : marcarFavoritoApi(id, favorito);

export const borrarEntrada = (id: number) => (esAndroid ? historialMovil.borrar(id) : borrarEntradaApi(id));

export const limpiarHistorial = () => (esAndroid ? historialMovil.limpiar() : limpiarHistorialApi());