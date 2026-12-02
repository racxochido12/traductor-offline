import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export default function PantallaModelos({ onListo }: { onListo: () => void }) {
  const [ruta, setRuta] = useState("G:\\Proyectos\\traductor-offline\\models");
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  const usar = async () => {
    setCargando(true);
    setError(null);
    try {
      await invoke<string>("configurar_modelos", { ruta });
      onListo();
    } catch (e) {
      setError(String(e));
    } finally {
      setCargando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-zinc-950 p-6">
      <div className="w-full max-w-xl flex flex-col gap-4 rounded-2xl border border-zinc-800 bg-zinc-900 p-8">
        <h2 className="text-2xl font-semibold">Configurar modelos de IA</h2>
        <p className="text-sm text-zinc-400">
          Escribe la carpeta donde están los modelos (~9.5 GB). Debe contener el archivo
          <code className="mx-1 text-zinc-200">translategemma-12b-it.Q4_K_M.gguf</code>
          y las carpetas <code className="text-zinc-200">whisper-large-v3-turbo</code>,{" "}
          <code className="text-zinc-200">tts</code> , <code className="text-zinc-200">tessdata</code> y <code className="text-zinc-200">api</code>.
        </p>
        <input
          value={ruta}
          onChange={(e) => setRuta(e.target.value)}
          className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 outline-none focus:border-sky-500"
        />
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button
          onClick={usar}
          disabled={cargando || !ruta.trim()}
          className="rounded-lg bg-sky-600 px-4 py-2 font-medium hover:bg-sky-500 disabled:opacity-40"
        >
          {cargando ? "Iniciando motores..." : "Usar esta carpeta"}
        </button>
        <p className="text-xs text-zinc-500">Solo se pide una vez. Se guarda en %APPDATA%\TraductorOffline\ajustes.json</p>
      </div>
    </div>
  );
}


