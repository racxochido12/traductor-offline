import os
import tempfile
import time
from pathlib import Path

import httpx
from fastapi import FastAPI, File, Form, HTTPException, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from lingua import IsoCode639_1, Language, LanguageDetectorBuilder
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

import historial
import ocr
import stt
import tts
from config import IDIOMAS, LLAMA_HEALTH_URL, LLAMA_URL, MAX_CARACTERES, ORIGENES_PERMITIDOS

app = FastAPI(title="Traductor Offline API", version="0.2.0")
app.add_middleware(CORSMiddleware, allow_origins=ORIGENES_PERMITIDOS,
                   allow_methods=["*"], allow_headers=["*"], expose_headers=["X-Tiempo-Ms"])

# Detector de idioma limitado a los idiomas configurados (mas preciso y rapido)
_lenguas = [Language.from_iso_code_639_1(getattr(IsoCode639_1, c.upper())) for c in IDIOMAS]
detector = LanguageDetectorBuilder.from_languages(*_lenguas).build()


class PeticionTraducir(BaseModel):
    texto: str = Field(min_length=1, max_length=MAX_CARACTERES)
    origen: str = "auto"
    destino: str


class PeticionDetectar(BaseModel):
    texto: str = Field(min_length=1, max_length=MAX_CARACTERES)


def detectar_idioma(texto: str) -> str | None:
    lengua = detector.detect_language_of(texto)
    return lengua.iso_code_639_1.name.lower() if lengua else None


@app.get("/health")
async def health():
    try:
        async with httpx.AsyncClient(timeout=3) as cliente:
            r = await cliente.get(LLAMA_HEALTH_URL)
        motor = "ok" if r.status_code == 200 else f"error {r.status_code}"
    except httpx.HTTPError:
        motor = "apagado"
    return {"api": "ok", "motor_traduccion": motor}


@app.get("/idiomas")
def idiomas():
    return {"idiomas": [{"codigo": c, "nombre": n} for c, n in IDIOMAS.items()]}


@app.post("/detectar")
def detectar(p: PeticionDetectar):
    return {"idioma": detectar_idioma(p.texto)}


@app.post("/traducir")
async def traducir(p: PeticionTraducir):
    if p.destino not in IDIOMAS:
        raise HTTPException(400, f"Idioma destino no soportado: {p.destino}")
    origen = p.origen
    if origen == "auto":
        origen = detectar_idioma(p.texto)
        if origen is None:
            raise HTTPException(422, "No se pudo detectar el idioma del texto")
    elif origen not in IDIOMAS:
        raise HTTPException(400, f"Idioma origen no soportado: {origen}")

    if origen == p.destino:
        return {"traduccion": p.texto, "origen": origen, "destino": p.destino, "ms": 0}

    cuerpo = {
        "messages": [{"role": "user", "content": p.texto}],
        "chat_template_kwargs": {"source_lang_code": origen, "target_lang_code": p.destino},
        "temperature": 0,
        "max_tokens": 2048,
    }
    inicio = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=120) as cliente:
            r = await cliente.post(LLAMA_URL, json=cuerpo)
            r.raise_for_status()
    except httpx.ConnectError:
        raise HTTPException(503, "El motor de traduccion (llama-server) no esta corriendo")
    except httpx.HTTPError as e:
        raise HTTPException(502, f"Error del motor de traduccion: {e}")

    traduccion = r.json()["choices"][0]["message"]["content"].strip()
    ms = round((time.perf_counter() - inicio) * 1000)
    return {"traduccion": traduccion, "origen": origen, "destino": p.destino, "ms": ms}


@app.post("/transcribir")
async def transcribir_audio(audio: UploadFile = File(...), idioma: str = Form("auto")):
    """Recibe un audio (wav, webm, mp3...) y devuelve el texto y el idioma hablado."""
    if idioma != "auto" and idioma not in IDIOMAS:
        raise HTTPException(400, f"Idioma no soportado: {idioma}")
    datos = await audio.read()
    if not datos:
        raise HTTPException(400, "El audio esta vacio")
    sufijo = Path(audio.filename or "audio.webm").suffix or ".webm"
    with tempfile.NamedTemporaryFile(delete=False, suffix=sufijo) as tmp:
        tmp.write(datos)
        ruta = tmp.name
    try:
        return await run_in_threadpool(stt.transcribir, ruta, None if idioma == "auto" else idioma)
    except Exception as e:
        raise HTTPException(500, f"Error al transcribir: {e}")
    finally:
        os.remove(ruta)


class PeticionHablar(BaseModel):
    texto: str = Field(min_length=1, max_length=MAX_CARACTERES)
    idioma: str
    velocidad: float = Field(1.0, ge=0.5, le=2.0)


@app.post("/hablar")
async def hablar(p: PeticionHablar):
    """Convierte texto en voz y devuelve un archivo WAV."""
    if p.idioma not in IDIOMAS:
        raise HTTPException(400, f"Idioma no soportado: {p.idioma}")
    try:
        datos, ms = await run_in_threadpool(tts.sintetizar, p.texto, p.idioma, p.velocidad)
    except Exception as e:
        raise HTTPException(500, f"Error al generar la voz: {e}")
    return Response(content=datos, media_type="audio/wav", headers={"X-Tiempo-Ms": str(ms)})


@app.post("/ocr")
async def leer_imagen(imagen: UploadFile = File(...), idioma: str = Form("auto")):
    """Recibe una imagen (png, jpg, webp...) y devuelve el texto que contiene."""
    if idioma != "auto" and idioma not in IDIOMAS:
        raise HTTPException(400, f"Idioma no soportado: {idioma}")
    datos = await imagen.read()
    if not datos:
        raise HTTPException(400, "La imagen esta vacia")
    sufijo = Path(imagen.filename or "imagen.png").suffix or ".png"
    with tempfile.NamedTemporaryFile(delete=False, suffix=sufijo) as tmp:
        tmp.write(datos)
        ruta = tmp.name
    try:
        return await run_in_threadpool(ocr.leer, ruta, None if idioma == "auto" else idioma)
    except Exception as e:
        raise HTTPException(500, f"Error al leer la imagen: {e}")
    finally:
        os.remove(ruta)


class PeticionGuardar(BaseModel):
    texto: str = Field(min_length=1, max_length=MAX_CARACTERES)
    traduccion: str = Field(min_length=1)
    origen: str
    destino: str


class PeticionFavorito(BaseModel):
    favorito: bool


@app.post("/historial")
def guardar_historial(p: PeticionGuardar):
    return historial.guardar(p.texto, p.traduccion, p.origen, p.destino)


@app.get("/historial")
def ver_historial(limite: int = 100, buscar: str = "", favoritos: bool = False):
    return {"elementos": historial.listar(limite, buscar, favoritos)}


@app.put("/historial/{id_}/favorito")
def marcar_favorito(id_: int, p: PeticionFavorito):
    fila = historial.marcar_favorito(id_, p.favorito)
    if fila is None:
        raise HTTPException(404, "No existe esa entrada")
    return fila


@app.delete("/historial/{id_}")
def borrar_entrada(id_: int):
    if not historial.borrar(id_):
        raise HTTPException(404, "No existe esa entrada")
    return {"ok": True}


@app.delete("/historial")
def limpiar_historial():
    return {"borrados": historial.limpiar()}
