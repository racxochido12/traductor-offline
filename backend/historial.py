"""Historial y favoritos en SQLite."""
import sqlite3
import threading
import time
from contextlib import contextmanager

from config import DATA_DIR

DATA_DIR.mkdir(parents=True, exist_ok=True)
DB = DATA_DIR / "historial.db"
VENTANA_FUSION = 120  # segundos: si sigues escribiendo, se actualiza la misma entrada
_candado = threading.Lock()


@contextmanager
def _db():
    con = sqlite3.connect(DB)
    con.row_factory = sqlite3.Row
    try:
        with con:
            yield con
    finally:
        con.close()


def _iniciar() -> None:
    with _db() as con:
        con.execute(
            """CREATE TABLE IF NOT EXISTS historial (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                texto TEXT NOT NULL,
                traduccion TEXT NOT NULL,
                origen TEXT NOT NULL,
                destino TEXT NOT NULL,
                favorito INTEGER NOT NULL DEFAULT 0,
                creado REAL NOT NULL,
                actualizado REAL NOT NULL)"""
        )
        con.execute("CREATE INDEX IF NOT EXISTS ix_historial_fecha ON historial(actualizado DESC)")


_iniciar()


def _fila(con, id_: int) -> dict | None:
    f = con.execute("SELECT * FROM historial WHERE id = ?", (id_,)).fetchone()
    return dict(f) if f else None


def guardar(texto: str, traduccion: str, origen: str, destino: str) -> dict:
    ahora = time.time()
    with _candado, _db() as con:
        ult = con.execute("SELECT * FROM historial ORDER BY actualizado DESC LIMIT 1").fetchone()
        sigue_escribiendo = (
            ult is not None
            and not ult["favorito"]
            and ult["destino"] == destino
            and ahora - ult["actualizado"] < VENTANA_FUSION
            and (
                texto.startswith(ult["texto"])
                or (ult["texto"].startswith(texto) and len(texto) >= 0.6 * len(ult["texto"]))
            )
        )
        if sigue_escribiendo:
            id_ = ult["id"]
            con.execute(
                "UPDATE historial SET texto=?, traduccion=?, origen=?, actualizado=? WHERE id=?",
                (texto, traduccion, origen, ahora, id_),
            )
        else:
            igual = con.execute("SELECT id FROM historial WHERE texto=? AND destino=?", (texto, destino)).fetchone()
            if igual:
                id_ = igual["id"]
                con.execute(
                    "UPDATE historial SET traduccion=?, origen=?, actualizado=? WHERE id=?",
                    (traduccion, origen, ahora, id_),
                )
            else:
                cur = con.execute(
                    "INSERT INTO historial (texto, traduccion, origen, destino, creado, actualizado) VALUES (?,?,?,?,?,?)",
                    (texto, traduccion, origen, destino, ahora, ahora),
                )
                id_ = cur.lastrowid
        return _fila(con, id_)


def listar(limite: int = 100, buscar: str = "", solo_favoritos: bool = False) -> list[dict]:
    sql = "SELECT * FROM historial WHERE 1=1"
    params: list = []
    if solo_favoritos:
        sql += " AND favorito = 1"
    if buscar:
        sql += " AND (texto LIKE ? OR traduccion LIKE ?)"
        params += [f"%{buscar}%", f"%{buscar}%"]
    sql += " ORDER BY actualizado DESC LIMIT ?"
    params.append(max(1, min(limite, 1000)))
    with _db() as con:
        return [dict(f) for f in con.execute(sql, params).fetchall()]


def marcar_favorito(id_: int, favorito: bool) -> dict | None:
    with _candado, _db() as con:
        con.execute("UPDATE historial SET favorito=? WHERE id=?", (1 if favorito else 0, id_))
        return _fila(con, id_)


def borrar(id_: int) -> bool:
    with _candado, _db() as con:
        return con.execute("DELETE FROM historial WHERE id=?", (id_,)).rowcount > 0


def limpiar() -> int:
    """Borra todo excepto los favoritos."""
    with _candado, _db() as con:
        return con.execute("DELETE FROM historial WHERE favorito = 0").rowcount
