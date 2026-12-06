# Traductor Offline

Traductor de escritorio para Windows que funciona **100% sin internet**: escribe, habla o pega una imagen y obtén la traducción en menos de 1 segundo, con lectura en voz alta. Todos los modelos de IA corren en tu propia PC.

![Captura de la app](docs/captura.png)

**Descargas:** instalador de Windows y APK de Android en [Releases](https://github.com/racxochido12/traductor-offline/releases). Los modelos de IA no se incluyen (ver "Modelos").
## Funciones

- **8 idiomas:** español, inglés, alemán, francés, italiano, japonés, chino (mandarín) y portugués
- **Traducción mientras escribes**, con detección automática del idioma
- **🎤 Voz a texto:** habla y se transcribe y traduce
- **🔊 Texto a voz:** escucha la traducción en el idioma de destino
- **🖼️ OCR:** lee texto de imágenes (archivo, `Ctrl + V` o arrastrar), incluido japonés y chino
- **🕘 Historial y ⭐ favoritos** con búsqueda
- **Instalador .exe** (440 MB) y **versión portátil**

## Versión Android (v1.1.0)

Desde la v1.1.0 el traductor también funciona en un teléfono Android, **100% sin internet**: traducción, voz, micrófono, lectura de imágenes e historial corren dentro del teléfono. Probado en un POCO X5 Pro (Snapdragon 778G, 8 GB de RAM, Android 14).

<p align="center">
  <img src="docs/android-1.jpg" width="200" alt="Traductor Offline en Android">
  <img src="docs/android-2.jpg" width="200" alt="Traductor Offline en Android">
  <img src="docs/android-3.jpg" width="200" alt="Traductor Offline en Android">
  <img src="docs/android-4.jpg" width="200" alt="Traductor Offline en Android">
</p>

| Parte | PC (Windows) | Teléfono (Android) |
| --- | --- | --- |
| Traducción | TranslateGemma 12B Q4_K_M en GPU (~0.6 s/frase) | TranslateGemma 4B Q4_K_M en CPU, 4 hilos (~5 s/frase, con streaming) |
| Voz a texto | Whisper large-v3-turbo (faster-whisper) | Whisper small int8 (sherpa-onnx) |
| Texto a voz | Kokoro + Piper (alemán) | Kokoro int8 + Piper int8 (sherpa-onnx); japonés pasado a kana con Lindera |
| Leer imágenes | Tesseract 5 | ML Kit Text Recognition v2 (latino, japonés, chino; modelos dentro del APK) |
| Detectar idioma | lingua-py | ML Kit Language ID |
| Historial | SQLite (API FastAPI) | Memoria interna de la app |

**Instalación en Android:**

1. Instala `app-universal-release.apk` (desde Releases).
2. Copia al teléfono, en `Download`, una carpeta `models-android` con `translategemma-4b-it.Q4_K_M.gguf` y la carpeta `voz` (`sherpa-onnx-whisper-small`, `kokoro-int8-multi-lang-v1_0`, `vits-piper-de_DE-thorsten-high-int8`, de los modelos publicados por k2-fsa/sherpa-onnx).
3. Abre la app, pulsa **Importar modelos** y elige esa carpeta. La app copia los modelos (~3 GB) a su memoria interna y arranca el motor.

**Tecnologías de la versión Android:** Tauri 2 (Android) · llama.cpp b12904 para arm64 (CPU) · sherpa-onnx 1.13.8 (crate de Rust) · Lindera 4.0.0 con IPADIC · ML Kit Text Recognition 16.0.1 y Language ID 17.0.6 · plugin propio en Kotlin (OCR, detección e importación de modelos).

**Problemas resueltos en Android:**

- La versión final rompía el OCR: R8 (`optimization { enable = true }` en el `build.gradle.kts` de release) renombraba clases internas de ML Kit. Se desactivó.
- La voz francesa no sonaba: en espeak-ng la voz se llama `fr`, no `fr-fr`.
- La voz japonesa decía "Japanese letter": espeak-ng no lee kanji ni palabras latinas pegadas al japonés. Se convierte el texto a katakana con Lindera y se separan las palabras latinas.
- La build de llama.cpp para Snapdragon (OpenCL/Hexagon) no funcionó en el 778G: se usa la build de CPU.
- El selector de imágenes del WebView perdía el resultado: la galería se abre desde el plugin de Kotlin.
- La conexión al motor local (`127.0.0.1`) sin HTTPS se permite solo para esa dirección con `network_security_config`.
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