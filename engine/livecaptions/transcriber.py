import os
import sysconfig
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .config import AUTO_LANGUAGES, SAMPLE_RATE, model_dir

# El motor nunca usa la red: los modelos los baja y verifica scripts/setup.ps1.
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"


def _register_cuda_dlls() -> None:
    nvidia = Path(sysconfig.get_path("purelib")) / "nvidia"
    for folder in nvidia.glob("*/bin"):
        os.add_dll_directory(str(folder))
        # CTranslate2 carga cuBLAS con LoadLibrary, que busca en PATH.
        os.environ["PATH"] = f"{folder}{os.pathsep}{os.environ['PATH']}"


_register_cuda_dlls()

from faster_whisper import WhisperModel  # noqa: E402


# Frases que Whisper inventa con música o silencio: vienen de los créditos de sus datos de entrenamiento.
_HALLUCINATIONS = (
    "thanks for watching", "thank you for watching", "please subscribe",
    "gracias por ver", "suscríbete", "amara.org", "subtítulos realizados por",
    "시청해 주셔서 감사합니다", "구독과 좋아요",
)


def keep_segment(text: str, no_speech_prob: float, avg_logprob: float,
                 compression_ratio: float) -> bool:
    if compression_ratio > 2.4:  # bucle de texto repetido
        return False
    if no_speech_prob > 0.6 and avg_logprob < -1.0:  # mismo criterio que Whisper
        return False
    lowered = text.casefold()
    return not any(phrase in lowered for phrase in _HALLUCINATIONS)


# Con voces de fondo o ruido, Whisper «oye» frases que nadie dice, pero con poca seguridad: se
# descartan las palabras por debajo de MIN_WORD_P y las frases cuya media no llega a MIN_SEGMENT_P.
MIN_WORD_P = 0.3
MIN_SEGMENT_P = 0.7


def confident_words(words) -> list:
    if not words or sum(w.probability for w in words) / len(words) < MIN_SEGMENT_P:
        return []
    return [w for w in words if w.probability >= MIN_WORD_P]


@dataclass(frozen=True)
class Word:
    start: float
    end: float
    text: str


class Transcriber:
    def __init__(self, model: str):
        path = model_dir(model)
        if not (path / "model.bin").is_file():
            raise FileNotFoundError(
                f"Falta el modelo {model}. Ejecuta scripts/setup.ps1"
                + (" -LargeV3" if model == "large-v3" else ""))
        self._model = WhisperModel(
            str(path), device="cuda", compute_type="float16", local_files_only=True)
        # La primera pasada en CUDA tarda unos 10 s; mejor aquí que en la primera frase.
        noise = np.random.default_rng(0).normal(0, 0.05, SAMPLE_RATE * 2)
        self.transcribe(noise.astype(np.float32), None, 1, "")

    def transcribe(self, audio: np.ndarray, language: str | None,
                   beam_size: int, prompt: str, current: str | None = None,
                   switch_p: float = 0.75) -> tuple[list[Word], str]:
        """Sin idioma, elige entre AUTO_LANGUAGES. Para dejar `current` hace falta que el otro
        idioma tenga al menos `switch_p`: una frase en japonés en una película en inglés no
        debe cambiar los subtítulos de idioma."""
        if language is None:
            _, _, probabilities = self._model.detect_language(audio)
            scores = dict(probabilities)
            self.language_scores = {code: scores.get(code, 0.0) for code in AUTO_LANGUAGES}
            language = max(AUTO_LANGUAGES, key=lambda code: scores.get(code, 0.0))
            if current in AUTO_LANGUAGES and scores.get(language, 0.0) < switch_p:
                language = current
        segments, info = self._model.transcribe(
            audio,
            language=language,
            beam_size=beam_size,
            initial_prompt=prompt or None,
            word_timestamps=True,
            condition_on_previous_text=False,
            # Sin reintentos a otras temperaturas: multiplican el retraso. A cambio,
            # keep_segment descarta los bucles y las frases inventadas.
            temperature=0.0,
        )
        words = [Word(w.start, w.end, w.word) for s in segments
                 if keep_segment(s.text, s.no_speech_prob, s.avg_logprob, s.compression_ratio)
                 for w in confident_words(s.words)]
        return words, info.language
