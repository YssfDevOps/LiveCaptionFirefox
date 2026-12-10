import os
import secrets
from dataclasses import dataclass
from pathlib import Path

HOST = "127.0.0.1"
PORT = 47653
SAMPLE_RATE = 16000

ENGINE_DIR = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Preset:
    step_s: float
    beam_size: int


PRESETS = {
    "fast": Preset(step_s=0.4, beam_size=1),
    "balanced": Preset(step_s=0.6, beam_size=1),
    "accurate": Preset(step_s=1.0, beam_size=5),
}
MODELS = ("large-v3-turbo", "large-v3")
LANGUAGES = ("auto", "en", "es", "ko")


def model_dir(name: str) -> Path:
    return ENGINE_DIR / "models" / name


def token_path() -> Path:
    return Path(os.environ["LOCALAPPDATA"]) / "LiveCaptions" / "token"


def load_token(path: Path | None = None) -> str:
    """Token que el add-on presenta al conectar. Se crea una vez y no caduca."""
    path = path or token_path()
    if path.is_file():
        return path.read_text("ascii").strip()
    path.parent.mkdir(parents=True, exist_ok=True)
    token = secrets.token_urlsafe(32)
    path.write_text(token, "ascii")
    return token
