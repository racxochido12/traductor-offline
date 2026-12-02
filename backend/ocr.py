"""Lectura de texto en imagenes con Tesseract (modelos tessdata_best).

Deteccion automatica: lee con los modelos latinos; si la confianza es baja,
prueba japones y chino y se queda con el resultado mas confiable.
"""
import os
import re
import time

import pytesseract
from PIL import Image, ImageOps

from config import TESSDATA_DIR, TESSERACT_EXE

pytesseract.pytesseract.tesseract_cmd = str(TESSERACT_EXE)
os.environ["TESSDATA_PREFIX"] = str(TESSDATA_DIR)

# codigo de la app -> modelo de Tesseract
MODELOS = {"es": "spa", "en": "eng", "de": "deu", "fr": "fra", "it": "ita", "pt": "por", "ja": "jpn", "zh": "chi_sim"}
LATINOS = "spa+eng+deu+fra+ita+por"
UMBRAL_CONFIANZA = 75  # por debajo de esto, tambien se prueban japones y chino
CONFIG = "--oem 1 --psm 3"

_CJK = r"\u3000-\u9fff\uff00-\uffef"
_ESPACIOS_CJK = re.compile(rf"(?<=[{_CJK}])[ \t]+(?=[{_CJK}])")
_KANA = re.compile(r"[\u3040-\u30ff]")  # hiragana y katakana = japones


def _preparar(img: Image.Image) -> Image.Image:
    img = ImageOps.exif_transpose(img).convert("L")
    if img.width < 1200:
        img = img.resize((img.width * 2, img.height * 2), Image.LANCZOS)
    return img


def _ocr(img: Image.Image, modelo: str) -> tuple[str, float]:
    """Devuelve (texto, confianza promedio 0-100) en una sola pasada."""
    d = pytesseract.image_to_data(img, lang=modelo, config=CONFIG, output_type=pytesseract.Output.DICT)
    lineas: list[str] = []
    actual: list[str] = []
    clave_ant = None
    confianzas: list[float] = []
    for i, palabra in enumerate(d["text"]):
        palabra = palabra.strip()
        if not palabra:
            continue
        clave = (d["block_num"][i], d["par_num"][i], d["line_num"][i])
        if clave_ant is not None and clave != clave_ant:
            lineas.append(" ".join(actual))
            actual = []
            if clave[0] != clave_ant[0]:
                lineas.append("")  # linea en blanco entre bloques de texto
        actual.append(palabra)
        clave_ant = clave
        c = float(d["conf"][i])
        if c >= 0:
            confianzas.append(c)
    if actual:
        lineas.append(" ".join(actual))
    texto = _ESPACIOS_CJK.sub("", "\n".join(lineas)).strip()
    confianza = sum(confianzas) / len(confianzas) if confianzas else 0.0
    return texto, confianza


def leer(ruta: str, idioma: str | None = None) -> dict:
    inicio = time.perf_counter()
    with Image.open(ruta) as original:
        img = _preparar(original)

    if idioma in MODELOS:
        modelo = MODELOS[idioma]
        texto, confianza = _ocr(img, modelo)
    else:
        texto, confianza = _ocr(img, LATINOS)
        modelo = LATINOS
        if confianza < UMBRAL_CONFIANZA:
            candidatos = [(texto, confianza, LATINOS)]
            for m in ("jpn", "chi_sim"):
                t, c = _ocr(img, m)
                candidatos.append((t, c, m))
            texto, confianza, modelo = max(candidatos, key=lambda x: x[1])
            japones = candidatos[1]
            if modelo != "jpn" and len(_KANA.findall(japones[0])) >= 3:
                texto, confianza, modelo = japones

    return {
        "texto": texto,
        "modelo_ocr": modelo,
        "confianza": round(confianza, 1),
        "ms": round((time.perf_counter() - inicio) * 1000),
    }
