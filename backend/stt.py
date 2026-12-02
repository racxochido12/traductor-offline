"""Voz a texto con faster-whisper en la GPU."""
import os
import sys
import threading
import time
from pathlib import Path


def _registrar_dlls_nvidia() -> None:
    """En Windows, agrega las DLL de cuBLAS y cuDNN instaladas con pip."""
    if os.name != "nt":
        return
    base = Path(sys.prefix) / "Lib" / "site-packages" / "nvidia"
    for sub in ("cublas", "cudnn", "cuda_runtime", "cuda_nvrtc"):
        carpeta = base / sub / "bin"
        if carpeta.is_dir():
            os.add_dll_directory(str(carpeta))
            os.environ["PATH"] = str(carpeta) + os.pathsep + os.environ.get("PATH", "")


_registrar_dlls_nvidia()

from faster_whisper import WhisperModel  # noqa: E402  (despues de registrar las DLL)

from config import WHISPER_DIR  # noqa: E402

_modelo: WhisperModel | None = None
_candado = threading.Lock()


def modelo() -> WhisperModel:
    """Carga el modelo una sola vez (la primera vez tarda unos segundos)."""
    global _modelo
    with _candado:
        if _modelo is None:
            _modelo = WhisperModel(str(WHISPER_DIR), device="cuda", compute_type="int8_float16")
        return _modelo


def transcribir(ruta_audio: str, idioma: str | None = None) -> dict:
    inicio = time.perf_counter()
    segmentos, info = modelo().transcribe(ruta_audio, language=idioma, beam_size=5, vad_filter=True)
    texto = " ".join(s.text.strip() for s in segmentos).strip()
    return {
        "texto": texto,
        "idioma": info.language,
        "probabilidad": round(info.language_probability, 3),
        "ms": round((time.perf_counter() - inicio) * 1000),
    }

