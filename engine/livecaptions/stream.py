"""Convierte audio continuo en subtítulos: detecta frases, las retranscribe y confirma texto."""
import threading
import time
from dataclasses import dataclass

import numpy as np
from faster_whisper.vad import VadOptions, get_speech_timestamps

from .agreement import LocalAgreement
from .config import SAMPLE_RATE, Preset
from .transcriber import Word

END_SILENCE_S = 0.5
SPLIT_S = 10.0      # una frase más larga se parte por la última palabra confirmada
MAX_BUFFER_S = 12.0  # con la GPU saturada se descarta lo más antiguo
LANGUAGE_LOCK_S = 2.0
_MARGIN = int(0.2 * SAMPLE_RATE)
_ONSET = int(0.5 * SAMPLE_RATE)
_PROMPT_CHARS = 200
_SENTENCE_END = (".", "?", "!", "。", "？", "！", "…")
SENTENCE_MIN_S = 4.0  # una frase corta ya la cierra la pausa que la sigue

_VAD = VadOptions(min_speech_duration_ms=250, speech_pad_ms=0,
                  min_silence_duration_ms=int(END_SILENCE_S * 1000))


@dataclass(frozen=True)
class Caption:
    id: int
    committed: str
    partial: str
    final: bool
    language: str


def detect_speech(audio: np.ndarray) -> list[tuple[int, int]]:
    """Tramos de voz en muestras. Si el último sigue abierto, termina en len(audio)."""
    peak = float(np.abs(audio).max(initial=0))
    if peak < 1e-4:
        return []
    # Un reproductor con el volumen bajo no debe quedarse sin subtítulos.
    audio = audio * min(0.5 / peak, 100.0)
    return [(s["start"], s["end"]) for s in get_speech_timestamps(audio, _VAD)]


def _join(words: list[Word]) -> str:
    return "".join(w.text for w in words).strip()


class CaptionStream:
    def __init__(self, transcriber, preset: Preset, language: str | None, clock=time.monotonic):
        self._transcriber = transcriber
        self._preset = preset
        self._fixed_language = language
        self._clock = clock
        self._lock = threading.Lock()
        self._buffer = np.empty(0, np.float32)
        self._base = 0  # posición absoluta de _buffer[0]
        self._dropped = False
        self._last_feed = self._last_step = clock()
        self._last_language: str | None = None
        self._prompt = ""
        self._id = 0
        self._new_utterance()

    def _new_utterance(self) -> None:
        self._id += 1
        self._agreement = LocalAgreement()
        self._committed: list[Word] = []
        self._shown = False
        self._language: str | None = self._fixed_language
        self._used_language: str | None = None

    @property
    def pending_s(self) -> float:
        return len(self._buffer) / SAMPLE_RATE

    def feed(self, audio: np.ndarray) -> None:
        if not len(audio):
            return
        with self._lock:
            self._buffer = np.concatenate([self._buffer, audio])
            self._last_feed = self._clock()
            excess = len(self._buffer) - int(MAX_BUFFER_S * SAMPLE_RATE)
            if excess > 0:
                self._buffer = self._buffer[excess:]
                self._base += excess
                self._dropped = True

    def _discard_before(self, position: int) -> None:
        with self._lock:
            count = position - self._base
            if count > 0:
                self._buffer = self._buffer[count:]
                self._base += count

    def step(self) -> Caption | None:
        now = self._clock()
        if now - self._last_step < self._preset.step_s:
            return None
        self._last_step = now
        with self._lock:
            audio, base, dropped = self._buffer, self._base, self._dropped
            self._dropped = False
            idle = now - self._last_feed
        if dropped and self._shown:
            # Lo ya confirmado no debe volver a transcribirse en la frase siguiente.
            if self._committed:
                self._discard_before(int(self._committed[-1].end * SAMPLE_RATE))
            return self._finish()
        if not len(audio):
            return None
        if idle > 0.1:
            # En silencio WASAPI no entrega datos: el tiempo sin datos cuenta como silencio.
            quiet = np.zeros(int(min(idle, 2 * END_SILENCE_S) * SAMPLE_RATE), np.float32)
            audio = np.concatenate([audio, quiet])

        speech = detect_speech(audio)
        if not speech:
            self._discard_before(base + len(audio) - _ONSET)
            return self._finish() if self._shown else None

        start, end = speech[0]
        closed = end < len(audio)
        first, last = max(0, start - _MARGIN), min(len(audio), end + _MARGIN)
        if not self._shown:
            self._discard_before(base + first)
        utterance = audio[first:last]
        fresh, partial = self._transcribe(utterance, base + first, (end - start) / SAMPLE_RATE)
        self._committed += fresh

        if closed:
            self._committed += self._agreement.flush()
            self._discard_before(base + end)
            return self._finish()
        if len(utterance) >= SENTENCE_MIN_S * SAMPLE_RATE and self._sentence_ended():
            # Una frase completa se cierra ya: el subtítulo cambia antes y el audio que se
            # vuelve a transcribir en cada paso es más corto, así que todo va más rápido.
            self._discard_before(int(self._committed[-1].end * SAMPLE_RATE))
            return self._finish()
        if len(utterance) >= SPLIT_S * SAMPLE_RATE:
            if not self._committed:
                self._committed += self._agreement.flush()
            cut = self._committed[-1].end * SAMPLE_RATE if self._committed else base + last
            self._discard_before(int(cut))
            return self._finish()
        if not self._committed and not partial:
            return None
        self._shown = True
        return Caption(self._id, _join(self._committed), _join(partial), False, self._used_language)

    def _sentence_ended(self) -> bool:
        return bool(self._committed) and self._committed[-1].text.rstrip().endswith(_SENTENCE_END)

    def _transcribe(self, audio: np.ndarray, position: int,
                    speech_s: float) -> tuple[list[Word], list[Word]]:
        language = self._language
        if language is None and speech_s < LANGUAGE_LOCK_S:
            language = self._last_language  # una palabra suelta no basta para detectar el idioma
        words, detected = self._transcriber.transcribe(
            audio, language, self._preset.beam_size, self._prompt)
        if self._language is None and speech_s >= LANGUAGE_LOCK_S:
            self._language = self._last_language = detected
        if self._used_language not in (None, detected):
            # Lo mostrado hasta ahora estaba en el idioma equivocado.
            self._agreement = LocalAgreement()
            self._committed = []
            self._prompt = ""
        self._used_language = detected
        offset = position / SAMPLE_RATE
        return self._agreement.update(
            [Word(w.start + offset, w.end + offset, w.text) for w in words])

    def _finish(self) -> Caption | None:
        text = _join(self._committed)
        caption = None
        if text or self._shown:
            caption = Caption(self._id, text, "", True, self._used_language or "")
        self._prompt = f"{self._prompt} {text}".strip()[-_PROMPT_CHARS:]
        self._new_utterance()
        return caption
