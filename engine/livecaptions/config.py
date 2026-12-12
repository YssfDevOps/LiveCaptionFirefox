from dataclasses import dataclass
from pathlib import Path

SAMPLE_RATE = 16000

ENGINE_DIR = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Preset:
    step_s: float
    beam_size: int
    # Al cerrar la frase se vuelve a transcribir entera con este beam (0: no). El texto
    # provisional sale igual de rápido y el definitivo gana precisión: sin esto, el beam 1
    # repite la frase anterior o inventa palabras con música de fondo.
    final_beam: int = 0


# Beam 5 en cada pasada: con ruido, el beam 1 enseñaba palabras inventadas mientras se hablaba.
# En una RTX 5070 Ti una pasada de 8 s con beam 5 tarda unos 0,18 s (0,27 s en «Detectar»).
PRESETS = {
    "fast": Preset(step_s=0.4, beam_size=5, final_beam=5),
    "balanced": Preset(step_s=0.6, beam_size=5, final_beam=5),
    "accurate": Preset(step_s=1.0, beam_size=5),
}
MODELS = ("large-v3-turbo", "large-v3")
LANGUAGES = ("auto", "en", "es")
# "auto" solo elige entre estos: con ruido, Whisper confunde el idioma y acaba traduciendo.
AUTO_LANGUAGES = ("en", "es")


def model_dir(name: str) -> Path:
    return ENGINE_DIR / "models" / name

