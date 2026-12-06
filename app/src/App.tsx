import { useEffect, useRef, useState } from "react";
import "./App.css";
import Historial from "./Historial";
import { elegirYLeerImagenMovil, esAndroid } from "./motorMovil";
import PantallaModelos from "./PantallaModelos";
import { invoke } from "@tauri-apps/api/core";
import { guardarHistorial, hablar, leerImagen, marcarFavorito, obtenerIdiomas, obtenerSalud, transcribir, traducir, type Entrada, type Idioma, type Salud } from "./api";

const MAX = 5000;
const MAX_SEGUNDOS = 120;

export default function App() {
  const [idiomas, setIdiomas] = useState<Idioma[]>([]);
  const [origen, setOrigen] = useState("auto");
  const [destino, setDestino] = useState("en");
  const [texto, setTexto] = useState("");
  const [resultado, setResultado] = useState("");
  const [detectado, setDetectado] = useState<string | null>(null);
  const [ms, setMs] = useState<number | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [salud, setSalud] = useState<Salud | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [grabando, setGrabando] = useState(false);
  const [segundos, setSegundos] = useState(0);
  const [transcribiendo, setTranscribiendo] = useState(false);
  const controlador = useRef<AbortController | null>(null);
  const grabador = useRef<MediaRecorder | null>(null);
  const reloj = useRef<number | null>(null);

  // Cargar idiomas y revisar el estado del motor cada 5 segundos
  useEffect(() => {
    // La API empaquetada tarda unos segundos en arrancar: reintentar cada 2 s (hasta 2 min)
    let cancelado = false;
    const cargarIdiomas = (intento = 0) => {
      obtenerIdiomas()
        .then((lista) => {
          if (cancelado) return;
          setIdiomas(lista);
          setError(null);
        })
        .catch(() => {
          if (cancelado) return;
          if (intento < 60) setTimeout(() => cargarIdiomas(intento + 1), 2000);
          else setError("No se pudo conectar con la API (puerto 8765)");
        });
    };
    cargarIdiomas();
    const revisar = () => obtenerSalud().then(setSalud).catch(() => setSalud(null));
    revisar();
    const id = setInterval(revisar, 5000);
    return () => {
      cancelado = true;
      clearInterval(id);
    };
  }, []);

  // Traduccion automatica: espera 600 ms despues de que dejas de escribir
  useEffect(() => {
    const limpio = texto.trim();
    if (!limpio) {
      setResultado("");
      setDetectado(null);
      setMs(null);
      setIdActual(null);
      return;
    }
    const t = setTimeout(async () => {
      controlador.current?.abort();
      const c = new AbortController();
      controlador.current = c;
      setCargando(true);
      setError(null);
      try {
        const r = await traducir(limpio, origen, destino, c.signal, (parcial) => setResultado(parcial));
        setResultado(r.traduccion);
        setMs(r.ms);
        setDetectado(origen === "auto" ? r.origen : null);
        guardarHistorial(limpio, r.traduccion, r.origen, destino)
          .then((g) => {
            setIdActual(g.id);
            setFavActual(!!g.favorito);
            setVersionHistorial((v) => v + 1);
          })
          .catch(() => {});
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError((e as Error).message);
      } finally {
        if (controlador.current === c) setCargando(false);
      }
    }, 600);
    return () => clearTimeout(t);
  }, [texto, origen, destino]);

  // Detener la grabacion automaticamente al llegar al limite
  useEffect(() => {
    if (grabando && segundos >= MAX_SEGUNDOS) grabador.current?.stop();
  }, [grabando, segundos]);

  const iniciarGrabacion = async () => {
    setError(null);
    try {
      const flujo = await navigator.mediaDevices.getUserMedia({ audio: true });
      const tipo = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
      const rec = new MediaRecorder(flujo, tipo ? { mimeType: tipo } : undefined);
      const trozos: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) trozos.push(e.data);
      };
      rec.onstop = async () => {
        flujo.getTracks().forEach((pista) => pista.stop());
        if (reloj.current) window.clearInterval(reloj.current);
        setGrabando(false);
        const audio = new Blob(trozos, { type: rec.mimeType || "audio/webm" });
        if (audio.size === 0) return;
        setTranscribiendo(true);
        try {
          const r = await transcribir(audio, origen);
          if (r.texto) setTexto(r.texto.slice(0, MAX));
          else setError("No se detectó voz en la grabación");
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setTranscribiendo(false);
        }
      };
      grabador.current = rec;
      rec.start();
      setSegundos(0);
      setGrabando(true);
      reloj.current = window.setInterval(() => setSegundos((s) => s + 1), 1000);
    } catch {
      setError("No se pudo acceder al micrófono. Revisa los permisos de micrófono de Windows.");
    }
  };

  const detenerGrabacion = () => grabador.current?.stop();

  const nombre = (c: string) => idiomas.find((i) => i.codigo === c)?.nombre ?? c;
  const origenReal = origen === "auto" ? detectado : origen;

  const intercambiar = () => {
    if (!origenReal) return;
    setOrigen(destino);
    setDestino(origenReal);
    setTexto(resultado);
  };

  const copiar = async () => {
    await navigator.clipboard.writeText(resultado);
    setCopiado(true);
    setTimeout(() => setCopiado(false), 1500);
  };

  const [reproduciendo, setReproduciendo] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Lee en voz alta la traduccion (Kokoro / Piper en la API)
  const escuchar = async () => {
    if (reproduciendo) {
      audioRef.current?.pause();
      setReproduciendo(false);
      return;
    }
    if (!resultado) return;
    setReproduciendo(true);
    try {
      const blob = await hablar(resultado, destino);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => {
        setReproduciendo(false);
        URL.revokeObjectURL(url);
      };
      await audio.play();
    } catch (e) {
      setError((e as Error).message);
      setReproduciendo(false);
    }
  };

  const [leyendo, setLeyendo] = useState(false);
  const [infoOcr, setInfoOcr] = useState<string | null>(null);
  const inputImagen = useRef<HTMLInputElement | null>(null);

  // OCR: lee el texto de una imagen y lo pone en el panel izquierdo
  const procesarImagen = async (archivo: Blob, nombreArchivo = "imagen.png") => {
    setError(null);
    setLeyendo(true);
    try {
      const r = await leerImagen(archivo, origen, nombreArchivo);
      setInfoOcr(`OCR ${r.modelo_ocr.includes("+") ? "latino" : r.modelo_ocr} · ${r.confianza >= 0 ? Math.round(r.confianza) + "% · " : ""}${r.ms} ms`);
      if (r.texto) setTexto(r.texto.slice(0, MAX));
      else setError("No se encontró texto en la imagen");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLeyendo(false);
    }
  };

  // Android: el plugin abre la galeria y lee la imagen (el selector del WebView pierde el resultado)
  const elegirImagenAndroid = async () => {
    setError(null);
    setLeyendo(true);
    try {
      const r = await elegirYLeerImagenMovil(origen);
      if (!r) return;
      setInfoOcr(`OCR ${r.modelo_ocr} \u00B7 ${r.ms} ms`);
      if (r.texto) setTexto(r.texto.slice(0, MAX));
      else setError("No se encontr\u00F3 texto en la imagen");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLeyendo(false);
    }
  };
  // Pegar una captura con Ctrl + V en cualquier parte de la app
  useEffect(() => {
    const alPegar = (e: ClipboardEvent) => {
      const item = Array.from(e.clipboardData?.items ?? []).find((i) => i.type.startsWith("image/"));
      const archivo = item?.getAsFile();
      if (archivo) {
        e.preventDefault();
        procesarImagen(archivo, archivo.name || "captura.png");
      }
    };
    window.addEventListener("paste", alPegar);
    return () => window.removeEventListener("paste", alPegar);
  });

  const [historialAbierto, setHistorialAbierto] = useState(false);
  const [idActual, setIdActual] = useState<number | null>(null);
  const [favActual, setFavActual] = useState(false);
  const [versionHistorial, setVersionHistorial] = useState(0);

  const alternarFavoritoActual = async () => {
    if (idActual === null) return;
    try {
      const r = await marcarFavorito(idActual, !favActual);
      setFavActual(!!r.favorito);
      setVersionHistorial((v) => v + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const elegirDelHistorial = (e: Entrada) => {
    setOrigen(e.origen);
    setDestino(e.destino);
    setTexto(e.texto);
    setHistorialAbierto(false);
  };

  const [estadoServicios, setEstadoServicios] = useState("desarrollo");
  useEffect(() => {
    invoke<string>("estado_servicios").then(setEstadoServicios).catch(() => setEstadoServicios("desarrollo"));
  }, []);

  // Tamano de la interfaz: escala todo (texto, cuadros, iconos) cambiando el tamano base
  const TAMANOS = [
    { id: "chico", px: 13, nombre: "Chico" },
    { id: "normal", px: 16, nombre: "Normal" },
    { id: "grande", px: 19, nombre: "Grande" },
  ];
  const tamanoInicial = esAndroid ? "chico" : "normal";
  const [tamano, setTamano] = useState(() => {
    try {
      return localStorage.getItem("tamano") ?? tamanoInicial;
    } catch {
      return tamanoInicial;
    }
  });
  const tamanoActual = TAMANOS.find((t) => t.id === tamano) ?? TAMANOS[1];
  useEffect(() => {
    document.documentElement.style.fontSize = `${tamanoActual.px}px`;
    try {
      localStorage.setItem("tamano", tamano);
    } catch {
      /* sin almacenamiento: se usa el tamano solo en esta sesion */
    }
  }, [tamano]);
  const cambiarTamano = () => {
    const i = TAMANOS.findIndex((t) => t.id === tamano);
    setTamano(TAMANOS[(i + 1) % TAMANOS.length].id);
  };

  const estado = !salud
    ? idiomas.length
      ? { t: "API desconectada", c: "bg-red-500" }
      : { t: "Iniciando motores...", c: "bg-amber-500 animate-pulse" }
    : salud.motor_traduccion === "ok"
      ? { t: esAndroid ? "Motor listo (CPU)" : "Motor listo (GPU)", c: "bg-emerald-500" }
      : { t: "Motor apagado", c: "bg-amber-500" };

  const selector = "flex-1 bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 outline-none focus:border-sky-500";

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      <header className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 sm:px-6 sm:py-4 border-b border-zinc-800">
        <h1 className="text-xl font-semibold tracking-tight">Traductor Offline</h1>
        <div className="flex flex-wrap items-center gap-2 sm:gap-4 text-sm text-zinc-400">
          <button
            onClick={cambiarTamano}
            title="Tamaño de la interfaz"
            className="rounded-lg border border-zinc-700 px-3 py-1 hover:bg-zinc-800 hover:text-zinc-100"
          >
            Aa · {tamanoActual.nombre}
          </button>
          <button
            onClick={() => setHistorialAbierto(true)}
            className="rounded-lg border border-zinc-700 px-3 py-1 hover:bg-zinc-800 hover:text-zinc-100"
          >
            🕘 Historial
          </button>
          <span className="flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${estado.c}`} />
          {estado.t}
          </span>
        </div>
      </header>

      <main className="flex-1 p-3 sm:p-6 flex flex-col gap-3 sm:gap-4">
        <div className="flex items-center gap-3">
          <select value={origen} onChange={(e) => setOrigen(e.target.value)} className={selector}>
            <option value="auto">{detectado ? `Detectado: ${nombre(detectado)}` : "Detectar idioma"}</option>
            {idiomas.map((i) => (
              <option key={i.codigo} value={i.codigo}>{i.nombre}</option>
            ))}
          </select>
          <button
            onClick={intercambiar}
            disabled={!origenReal}
            title="Intercambiar idiomas"
            className="h-10 w-10 rounded-full border border-zinc-700 hover:bg-zinc-800 disabled:opacity-30"
          >
            ⇄
          </button>
          <select value={destino} onChange={(e) => setDestino(e.target.value)} className={selector}>
            {idiomas.map((i) => (
              <option key={i.codigo} value={i.codigo}>{i.nombre}</option>
            ))}
          </select>
        </div>

        <div className="grid flex-1 grid-cols-1 md:grid-cols-2 gap-4">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = Array.from(e.dataTransfer.files).find((x) => x.type.startsWith("image/"));
              if (f) procesarImagen(f, f.name);
            }}
            className="flex flex-col bg-zinc-900 border border-zinc-800 rounded-xl focus-within:border-sky-600"
          >
            <textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value.slice(0, MAX))}
              placeholder={transcribiendo ? "Transcribiendo tu voz..." : (esAndroid ? "Escribe, habla con \u{1F3A4} o lee una imagen con \u{1F5BC}\uFE0F..." : "Escribe, habla con 🎤, o pega una captura con Ctrl + V...")}
              autoFocus
              className="flex-1 min-h-64 resize-none bg-transparent p-4 text-lg outline-none"
            />
            <div className="flex justify-between items-center px-4 py-2 text-xs text-zinc-500 border-t border-zinc-800">
              <input
                ref={inputImagen}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) procesarImagen(f, f.name);
                  e.target.value = "";
                }}
              />
              <button
                onClick={() => (esAndroid ? elegirImagenAndroid() : inputImagen.current?.click())}
                disabled={leyendo}
                title={esAndroid ? "Leer texto de una imagen" : "Leer texto de una imagen (también puedes pegar una captura con Ctrl + V o arrastrar una imagen)"}
                className="rounded-full px-3 py-1 text-sm border border-zinc-700 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-40"
              >
                🖼️ {leyendo ? "Leyendo..." : "Imagen"}
              </button>
              <button onClick={() => setTexto("")} disabled={!texto} className="hover:text-zinc-200 disabled:opacity-30">
                Borrar
              </button>
              <button
                onClick={grabando ? detenerGrabacion : iniciarGrabacion}
                disabled={transcribiendo}
                title={grabando ? "Detener grabación" : "Hablar"}
                className={`rounded-full px-3 py-1 text-sm transition ${
                  grabando ? "bg-red-600 text-white animate-pulse" : "border border-zinc-700 hover:bg-zinc-800 hover:text-zinc-200"
                } disabled:opacity-40`}
              >
                🎤 {grabando ? `Detener (${segundos}s)` : transcribiendo ? "Transcribiendo..." : "Hablar"}
              </button>
              <span>{infoOcr ? `${infoOcr} | ` : ""}{texto.length} / {MAX}</span>
            </div>
          </div>

          <div className="flex flex-col bg-zinc-900/60 border border-zinc-800 rounded-xl">
            <div className="flex-1 min-h-64 p-4 text-lg whitespace-pre-wrap">
              {error ? (
                <span className="text-red-400">{error}</span>
              ) : resultado ? (
                <span className={cargando ? "opacity-50" : ""}>{resultado}</span>
              ) : (
                <span className="text-zinc-600">{cargando ? "Traduciendo..." : "La traducción aparecerá aquí"}</span>
              )}
            </div>
            <div className="flex justify-between items-center px-4 py-2 text-xs text-zinc-500 border-t border-zinc-800">
              <span>{cargando ? "Traduciendo..." : ms !== null ? `${ms} ms` : ""}</span>
              <button
                onClick={alternarFavoritoActual}
                disabled={idActual === null}
                title="Guardar en favoritos"
                className={`${favActual ? "text-amber-400" : "hover:text-zinc-200"} disabled:opacity-30`}
              >
                {favActual ? "★ Favorito" : "☆ Favorito"}
              </button>
              <button onClick={escuchar} disabled={!resultado && !reproduciendo} className="hover:text-zinc-200 disabled:opacity-30">{reproduciendo ? "⏹ Detener" : "🔊 Escuchar"}</button>
              <button onClick={copiar} disabled={!resultado} className="hover:text-zinc-200 disabled:opacity-30">
                {copiado ? "¡Copiado!" : "Copiar"}
              </button>
            </div>
          </div>
        </div>
      </main>
      <footer className="select-none pb-3 pt-1 text-center text-[11px] text-zinc-500">{"Traductor Offline v1.1 \u00B7 \u00A9 2026 \u00D3scar A Ram\u00EDrez Hern\u00E1ndez"}</footer>
      {estadoServicios === "sin_modelos" && <PantallaModelos onListo={() => setEstadoServicios("iniciados")} />}
      {estadoServicios.startsWith("error") && (
        <div className="fixed bottom-4 left-4 right-4 z-[60] rounded-lg bg-red-900/90 p-3 text-sm">{estadoServicios}</div>
      )}
      <Historial
        abierto={historialAbierto}
        onCerrar={() => setHistorialAbierto(false)}
        onElegir={elegirDelHistorial}
        nombre={nombre}
        version={versionHistorial}
      />
    </div>
  );
}









