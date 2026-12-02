# ===== Configuracion del Traductor Offline =====
# Los 3 idiomas del traductor (codigo ISO 639-1 : nombre). CAMBIALOS AQUI.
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

LLAMA_URL = "http://127.0.0.1:8080/v1/chat/completions"
LLAMA_HEALTH_URL = "http://127.0.0.1:8080/health"
MAX_CARACTERES = 5000

# Origenes que pueden llamar a la API (Vite en desarrollo y Tauri en produccion)
ORIGENES_PERMITIDOS = ["http://localhost:1420", "http://tauri.localhost", "tauri://localhost"]


# Modelo de voz a texto (Whisper)
from pathlib import Path
WHISPER_DIR = Path(__file__).resolve().parent.parent / "models" / "whisper-large-v3-turbo"

# Modelos de texto a voz (Kokoro + Piper aleman). Corren en CPU, no usan VRAM.
TTS_DIR = Path(__file__).resolve().parent.parent / "models" / "tts"

# OCR (texto en imagenes) con Tesseract. Los modelos de alta precision viven en el proyecto.
TESSERACT_EXE = Path(r"C:\Program Files\Tesseract-OCR\tesseract.exe")
TESSDATA_DIR = Path(__file__).resolve().parent.parent / "models" / "tessdata"

# Datos del usuario (historial). En Windows: %APPDATA%\TraductorOffline
import os
DATA_DIR = Path(os.environ.get("APPDATA", str(Path.home()))) / "TraductorOffline"
