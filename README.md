# Traductor Offline

Traductor de escritorio para Windows que funciona **100% sin internet**: escribe, habla o pega una imagen y obtén la traducción en menos de 1 segundo, con lectura en voz alta. Todos los modelos de IA corren en tu propia PC.

![Captura de la app](docs/captura.png)

## Funciones

- **8 idiomas:** español, inglés, alemán, francés, italiano, japonés, chino (mandarín) y portugués
- **Traducción mientras escribes**, con detección automática del idioma
- **🎤 Voz a texto:** habla y se transcribe y traduce
- **🔊 Texto a voz:** escucha la traducción en el idioma de destino
- **🖼️ OCR:** lee texto de imágenes (archivo, `Ctrl + V` o arrastrar), incluido japonés y chino
- **🕘 Historial y ⭐ favoritos** con búsqueda
- **Instalador .exe** (440 MB) y **versión portátil**

## Arquitectura

```mermaid
flowchart LR
    UI["Interfaz<br/>React + TypeScript + Tailwind"] --> TAURI["Tauri 2 (Rust)<br/>arranca y detiene los servicios"]
    UI -- HTTP 127.0.0.1:8765 --> API["API FastAPI<br/>(api.exe, PyInstaller)"]
    TAURI -. inicia .-> API
    TAURI -. inicia .-> LLAMA
    API -- HTTP 127.0.0.1:8080 --> LLAMA["llama.cpp + TranslateGemma 12B<br/>(GPU)"]
    API --> STT["faster-whisper large-v3-turbo<br/>(GPU)"]
    API --> TTS["Kokoro + Piper<br/>(CPU)"]
    API --> OCR["Tesseract 5<br/>(CPU)"]
    API --> DB[("SQLite<br/>historial")]
```

## Tecnologías

| Capa | Tecnología |
| --- | --- |
| Interfaz | React, TypeScript, Vite, Tailwind CSS |
| Escritorio | Tauri 2 (Rust), instalador NSIS |
| API | Python 3.12, FastAPI, Uvicorn, SQLite |
| Traducción | [TranslateGemma 12B](https://huggingface.co/google/translategemma-12b-it) (GGUF Q4_K_M) en [llama.cpp](https://github.com/ggml-org/llama.cpp) con CUDA |
| Voz a texto | [faster-whisper](https://github.com/SYSTRAN/faster-whisper) large-v3-turbo (`int8_float16`) |
| Texto a voz | [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx) (7 idiomas) + [Piper](https://github.com/OHF-Voice/piper1-gpl) (alemán) |
| OCR | [Tesseract 5](https://github.com/tesseract-ocr/tesseract) con [tessdata_best](https://github.com/tesseract-ocr/tessdata_best) |
| Detección de idioma | [lingua-py](https://github.com/pemistahl/lingua-py) |
| Empaquetado | PyInstaller + Tauri bundler |

## Rendimiento (RTX 3060 12 GB, 16 GB RAM)

| Métrica | Valor |
| --- | --- |
| Traducción de una frase | ~0.6 s |
| Transcripción de voz (después de cargar) | ~0.6 s |
| Arranque de la app con motores | ~12 s |
| VRAM en uso | ~9.8 GB |
| Instalador | 440 MB (+ ~11.5 GB de modelos aparte) |

## Requisitos

- Windows 10/11 de 64 bits
- GPU **NVIDIA con 12 GB de VRAM** o más, driver 550+
- 16 GB de RAM y ~13 GB libres en disco

## Modelos (no incluidos en el repositorio)

Colócalos en la carpeta `models/`:

| Archivo o carpeta | Origen |
| --- | --- |
| `translategemma-12b-it.Q4_K_M.gguf` | [GGUF en Hugging Face](https://huggingface.co/anilb/translategemma-gguf) |
| `whisper-large-v3-turbo/` | [mobiuslabsgmbh/faster-whisper-large-v3-turbo](https://huggingface.co/mobiuslabsgmbh/faster-whisper-large-v3-turbo) |
| `tts/kokoro-v1.0.onnx`, `tts/voices-v1.0.bin` | [kokoro-onnx model-files-v1.0](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0) |
| `tts/de_DE-thorsten-high.onnx` (+ `.json`) | [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices/tree/main/de/de_DE/thorsten/high) |
| `tessdata/*.traineddata` | [tessdata_best](https://github.com/tesseract-ocr/tessdata_best) (spa, eng, deu, fra, ita, por, jpn, chi_sim) + `osd` de [tessdata](https://github.com/tesseract-ocr/tessdata) |

Motores en `engines/`: [llama.cpp para Windows con CUDA 12.4](https://github.com/ggml-org/llama.cpp/releases) en `engines/llama/` y [Tesseract (UB Mannheim)](https://github.com/UB-Mannheim/tesseract/wiki) en `engines/tesseract/`.

## Desarrollo

```powershell
# 1) Motor de traduccion (ventana 1)
.\engines\llama\llama-server.exe -m .\models\translategemma-12b-it.Q4_K_M.gguf -ngl 99 -c 4096 -np 1 -fa on -ctk q8_0 -ctv q8_0 --port 8080

# 2) API (ventana 2)
cd backend; python -m venv .venv; .\.venv\Scripts\pip install -r requirements.txt
.\.venv\Scripts\python -m uvicorn main:app --port 8765 --reload --reload-exclude ".venv"

# 3) Interfaz (ventana 3)
cd app; npm install; npm run tauri dev
```

Compilar: `backend\build_api.ps1` genera `api.exe`, y `npm run tauri build` (en `app/`) genera el instalador.

## Problemas resueltos

- **PyAV 19** eliminó un parámetro que usa faster-whisper → versión fijada en `av==18.1.1`.
- **NSIS no admite instaladores de más de ~2 GB** → la API (1.95 GB) se movió junto a los modelos, y el instalador bajó a 440 MB.
- **Condición de carrera al arrancar:** la interfaz pedía los idiomas antes de que la API estuviera lista → reintentos cada 2 s con un estado "Iniciando motores...".
- **OCR de japonés y chino:** la detección de escritura con `osd` falla con poco texto → selección por confianza (latino → jpn/chi_sim, con kana = japonés).
- **VRAM justa (12 GB):** caché KV cuantizada (`q8_0`), un solo slot y Whisper en `int8_float16` → de 11.2 a 9.8 GB.

## Créditos y uso de IA

Este proyecto se desarrolló en **colaboración con Claude (Anthropic)**, un asistente de inteligencia artificial.

- **Óscar Armando Ramírez Hernández:** idea y objetivos del proyecto, requisitos y decisiones de diseño (idiomas, uso exclusivo de GPU, instalador + versión portátil), ejecución de cada paso en hardware real, pruebas funcionales sin internet, detección y reporte de errores, revisión del resultado y del manual de uso.
- **Claude (Anthropic):** investigación y comparación de tecnologías, diseño de la arquitectura, escritura de la mayor parte del código (Python, TypeScript/React y Rust), guía paso a paso y diagnóstico de errores a partir de las salidas reportadas.

## Licencias

- **Código de este repositorio:** [MIT](LICENSE).
- **Modelos y motores de terceros:** cada uno conserva su licencia. TranslateGemma ([Gemma Terms of Use](https://ai.google.dev/gemma/terms)), Whisper (MIT), Kokoro (Apache 2.0), Piper (GPL-3.0; cada voz tiene su propia licencia), Tesseract (Apache 2.0), llama.cpp (MIT).
- Proyecto de **uso personal y educativo**. No se distribuyen modelos ni binarios en este repositorio.

## Autor

**Óscar Armando Ramírez Hernández** — Ingeniería en Sistemas · Desarrollador Fullstack (Python + React)