import { useEffect, useRef, useState } from "react";
import "./App.css";
import { obtenerIdiomas, obtenerSalud, traducir, type Idioma, type Salud } from "./api";

const MAX = 5000;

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
  const controlador = useRef<AbortController | null>(null);

  // Cargar idiomas y revisar el estado del motor cada 5 segundos
  useEffect(() => {
    obtenerIdiomas().then(setIdiomas).catch(() => setError("No se pudo conectar con la API (puerto 8765)"));
    const revisar = () => obtenerSalud().then(setSalud).catch(() => setSalud(null));
    revisar();
    const id = setInterval(revisar, 5000);
    return () => clearInterval(id);
  }, []);

  // Traduccion automatica: espera 600 ms despues de que dejas de escribir
  useEffect(() => {
    const limpio = texto.trim();
    if (!limpio) {
      setResultado("");
      setDetectado(null);
      setMs(null);
      setError(null);
      return;
    }
    const t = setTimeout(async () => {
      controlador.current?.abort();
      const c = new AbortController();
      controlador.current = c;
      setCargando(true);
      setError(null);
      try {
        const r = await traducir(limpio, origen, destino, c.signal);
        setResultado(r.traduccion);
        setMs(r.ms);
        setDetectado(origen === "auto" ? r.origen : null);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError((e as Error).message);
      } finally {
        if (controlador.current === c) setCargando(false);
      }
    }, 600);
    return () => clearTimeout(t);
  }, [texto, origen, destino]);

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

  const estado = !salud
    ? { t: "API desconectada", c: "bg-red-500" }
    : salud.motor_traduccion === "ok"
      ? { t: "Motor listo (GPU)", c: "bg-emerald-500" }
      : { t: "Motor apagado", c: "bg-amber-500" };

  const selector = "flex-1 bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 outline-none focus:border-sky-500";

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      <header className="flex items-center justify-between px-6 py-4 border-b border-zinc-800">
        <h1 className="text-xl font-semibold tracking-tight">Traductor Offline</h1>
        <div className="flex items-center gap-2 text-sm text-zinc-400">
          <span className={`h-2.5 w-2.5 rounded-full ${estado.c}`} />
          {estado.t}
        </div>
      </header>

      <main className="flex-1 p-6 flex flex-col gap-4">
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
          <div className="flex flex-col bg-zinc-900 border border-zinc-800 rounded-xl focus-within:border-sky-600">
            <textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value.slice(0, MAX))}
              placeholder="Escribe o pega el texto aquí..."
              autoFocus
              className="flex-1 min-h-64 resize-none bg-transparent p-4 text-lg outline-none"
            />
            <div className="flex justify-between items-center px-4 py-2 text-xs text-zinc-500 border-t border-zinc-800">
              <button onClick={() => setTexto("")} disabled={!texto} className="hover:text-zinc-200 disabled:opacity-30">
                Borrar
              </button>
              <span>{texto.length} / {MAX}</span>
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
              <button onClick={copiar} disabled={!resultado} className="hover:text-zinc-200 disabled:opacity-30">
                {copiado ? "¡Copiado!" : "Copiar"}
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
