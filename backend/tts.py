"""Texto a voz: Kokoro para 7 idiomas y Piper para aleman. Corre en CPU (no usa VRAM)."""
import io
import threading
import time
import wave

import soundfile as sf

from config import TTS_DIR

# idioma -> (voz de Kokoro, idioma de espeak)
VOCES_KOKORO = {
    "es": ("ef_dora", "es"),
    "en": ("af_heart", "en-us"),
    "fr": ("ff_siwis", "fr-fr"),
    "it": ("if_sara", "it"),
    "pt": ("pf_dora", "pt-br"),
    "ja": ("jf_alpha", "ja"),
    "zh": ("zf_xiaobei", "cmn"),
}
VOZ_PIPER_DE = "de_DE-thorsten-high.onnx"

_kokoro = None
_piper_de = None
_g2p: dict = {}
_candado = threading.Lock()


def _kokoro_modelo():
    global _kokoro
    if _kokoro is None:
        from kokoro_onnx import Kokoro
        _kokoro = Kokoro(str(TTS_DIR / "kokoro-v1.0.onnx"), str(TTS_DIR / "voices-v1.0.bin"))
    return _kokoro


def _piper_modelo():
    global _piper_de
    if _piper_de is None:
        from piper import PiperVoice
        _piper_de = PiperVoice.load(str(TTS_DIR / VOZ_PIPER_DE))
    return _piper_de


def _fonemas(idioma: str, texto: str) -> str:
    """Japones y chino necesitan misaki para pronunciar bien."""
    if idioma not in _g2p:
        if idioma == "ja":
            from misaki import ja
            _g2p["ja"] = ja.JAG2P()
        else:
            from misaki import zh
            _g2p["zh"] = zh.ZHG2P()
    fonemas, _ = _g2p[idioma](texto)
    return fonemas


def sintetizar(texto: str, idioma: str, velocidad: float = 1.0) -> tuple[bytes, int]:
    """Devuelve (audio WAV en bytes, milisegundos)."""
    inicio = time.perf_counter()
    with _candado:
        if idioma == "de":
            from piper import SynthesisConfig
            buf = io.BytesIO()
            with wave.open(buf, "wb") as wav:
                _piper_modelo().synthesize_wav(texto, wav, syn_config=SynthesisConfig(length_scale=1 / velocidad))
            datos = buf.getvalue()
        else:
            voz, lang = VOCES_KOKORO[idioma]
            k = _kokoro_modelo()
            if idioma in ("ja", "zh"):
                muestras, sr = k.create(_fonemas(idioma, texto), voice=voz, speed=velocidad, is_phonemes=True)
            else:
                muestras, sr = k.create(texto, voice=voz, speed=velocidad, lang=lang)
            buf = io.BytesIO()
            sf.write(buf, muestras, sr, format="WAV")
            datos = buf.getvalue()
    return datos, round((time.perf_counter() - inicio) * 1000)
