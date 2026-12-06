import { useEffect, useState } from "react";
import { borrarEntrada, limpiarHistorial, marcarFavorito, verHistorial, type Entrada } from "./api";

type Props = {
  abierto: boolean;
  onCerrar: () => void;
  onElegir: (e: Entrada) => void;
  nombre: (codigo: string) => string;
  version: number;
};

const fecha = (segundos: number) =>
  new Date(segundos * 1000).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" });

export default function Historial({ abierto, onCerrar, onElegir, nombre, version }: Props) {
  const [elementos, setElementos] = useState<Entrada[]>([]);
  const [buscar, setBuscar] = useState("");
  const [soloFavoritos, setSoloFavoritos] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);

  const cargar = () =>
    verHistorial(buscar, soloFavoritos)
      .then((e) => {
        setElementos(e);
        setError(null);
      })
      .catch((e) => setError((e as Error).message));

  useEffect(() => {
    if (!abierto) return;
    const t = setTimeout(cargar, 250);
    return () => clearTimeout(t);
  }, [abierto, buscar, soloFavoritos, version]);

  const alternarFavorito = async (e: Entrada) => {
    await marcarFavorito(e.id, !e.favorito);
    cargar();
  };

  const borrar = async (id: number) => {
    await borrarEntrada(id);
    cargar();
  };

  const limpiar = async () => {
    if (!confirmando) {
      setConfirmando(true);
      setTimeout(() => setConfirmando(false), 4000);
      return;
    }
    setConfirmando(false);
    await limpiarHistorial();
    cargar();
  };

  if (!abierto) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50" onClick={onCerrar}>
      <aside
        className="h-full w-full max-w-md bg-zinc-900 border-l border-zinc-800 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800">
          <h2 className="text-lg font-semibold">Historial</h2>
          <button onClick={onCerrar} title="Cerrar" className="text-xl text-zinc-400 hover:text-zinc-100">
            ✕
          </button>
        </div>

        <div className="flex gap-2 px-5 py-3 border-b border-zinc-800">
          <input
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
            placeholder="Buscar en el historial..."
            className="flex-1 bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-1.5 text-sm outline-none focus:border-sky-500"
          />
          <button
            onClick={() => setSoloFavoritos(!soloFavoritos)}
            className={`rounded-lg px-3 text-sm border ${
              soloFavoritos ? "border-amber-500 text-amber-400" : "border-zinc-700 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            ⭐ Favoritos
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {error && <p className="p-5 text-sm text-red-400">{error}</p>}
          {!error && elementos.length === 0 && (
            <p className="p-5 text-sm text-zinc-500">
              {soloFavoritos ? "Aún no tienes favoritos." : "No hay traducciones guardadas."}
            </p>
          )}
          {elementos.map((e) => (
            <div
              key={e.id}
              onClick={() => onElegir(e)}
              className="px-5 py-3 border-b border-zinc-800 cursor-pointer hover:bg-zinc-800/60"
            >
              <div className="flex items-center justify-between text-xs text-zinc-500">
                <span>
                  {nombre(e.origen)} → {nombre(e.destino)} · {fecha(e.actualizado)}
                </span>
                <span className="flex gap-3">
                  <button
                    onClick={(ev) => {
                      ev.stopPropagation();
                      alternarFavorito(e);
                    }}
                    title={e.favorito ? "Quitar de favoritos" : "Agregar a favoritos"}
                    className={e.favorito ? "text-amber-400" : "opacity-50 hover:opacity-100"}
                  >
                    {e.favorito ? "★" : "☆"}
                  </button>
                  <button
                    onClick={(ev) => {
                      ev.stopPropagation();
                      borrar(e.id);
                    }}
                    title="Borrar"
                    className="opacity-40 hover:opacity-100"
                  >
                    🗑
                  </button>
                </span>
              </div>
              <p className="mt-1 text-sm text-zinc-400 line-clamp-2">{e.texto}</p>
              <p className="text-sm text-zinc-100 line-clamp-2">{e.traduccion}</p>
            </div>
          ))}
        </div>

        <div className="flex justify-between px-5 py-3 border-t border-zinc-800 text-xs text-zinc-500">
          <span>{elementos.length} elementos</span>
          <button onClick={limpiar} className={confirmando ? "text-red-400" : "hover:text-zinc-200"}>
            {confirmando ? "¿Seguro? Pulsa otra vez (se conservan los favoritos)" : "Borrar historial"}
          </button>
        </div>
      </aside>
    </div>
  );
}
