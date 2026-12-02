"""Punto de entrada de la API empaquetada (api.exe con PyInstaller)."""
import multiprocessing
import os

import uvicorn

from main import app

if __name__ == "__main__":
    multiprocessing.freeze_support()
    puerto = int(os.environ.get("TRADUCTOR_PUERTO_API", "8765"))
    uvicorn.run(app, host="127.0.0.1", port=puerto, log_level="info")
