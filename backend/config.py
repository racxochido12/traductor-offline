"""Configuracion del Traductor Offline.

En desarrollo usa las carpetas del proyecto. La app empaquetada (Tauri) pasa
las rutas reales con variables de entorno TRADUCTOR_*.
"""
import os
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent  # carpeta del proyecto (desarrollo)

# Idiomas del traductor (codigo ISO 639-1 : nombre)
IDIOMAS = {
    "es": "Español",
    "en": "Inglés",
    "de": "Alemán",
    "fr": "Francés",
    "it": "Italiano",
    "ja": "Japonés",
    "zh": "Chino",
    "pt": "Portugués",
}

# Motor de traduccion (llama-server)
PUERTO_LLAMA = int(os.environ.get("TRADUCTOR_PUERTO_LLAMA", "8080"))
LLAMA_URL = f"http://127.0.0.1:{PUERTO_LLAMA}/v1/chat/completions"
LLAMA_HEALTH_URL = f"http://127.0.0.1:{PUERTO_LLAMA}/health"
LLAMA_DIR = Path(os.environ.get("TRADUCTOR_LLAMA_DIR", RAIZ / "engines" / "llama"))  # sus DLL de CUDA se comparten con Whisper
MAX_CARACTERES = 5000

# Origenes que pueden llamar a la API (Vite en desarrollo y Tauri en produccion)
ORIGENES_PERMITIDOS = ["http://localhost:1420", "http://tauri.localhost", "tauri://localhost"]

# Modelos de IA
MODELS_DIR = Path(os.environ.get("TRADUCTOR_MODELOS", RAIZ / "models"))
WHISPER_DIR = MODELS_DIR / "whisper-large-v3-turbo"
TTS_DIR = MODELS_DIR / "tts"
TESSDATA_DIR = MODELS_DIR / "tessdata"

# Motor de OCR: copia dentro del proyecto o, si no existe, la instalacion de Windows
_TESS_LOCAL = RAIZ / "engines" / "tesseract" / "tesseract.exe"
TESSERACT_EXE = Path(os.environ.get(
    "TRADUCTOR_TESSERACT",
    _TESS_LOCAL if _TESS_LOCAL.exists() else r"C:\Program Files\Tesseract-OCR\tesseract.exe",
))

# Datos del usuario (historial). En Windows: %APPDATA%\TraductorOffline
DATA_DIR = Path(os.environ.get("APPDATA", str(Path.home()))) / "TraductorOffline"
