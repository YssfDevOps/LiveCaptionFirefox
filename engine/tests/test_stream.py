import numpy as np
import pytest

from livecaptions import stream
from livecaptions.config import Preset
from livecaptions.stream import CaptionStream
from livecaptions.transcriber import Word

RATE = 16000
WORD = int(0.4 * RATE)
PRESET = Preset(step_s=0.4, beam_size=1)


class Clock:
    now = 0.0

    def __call__(self):
        return self.now


class FakeTranscriber:
    """Cada muestra vale su posición absoluta, así se sabe qué palabras contiene el audio."""

    def __init__(self, clock, cost=0.0, languages=()):
        self.clock, self.cost, self.languages = clock, cost, list(languages)
        self.lengths, self.requested = [], []

    def transcribe(self, audio, language, beam_size, prompt):
        self.lengths.append(len(audio) / RATE)
        self.requested.append(language)
        self.clock.now += self.cost
        words = []
        voiced = audio[audio > 0].astype(np.int64) - 1
        for i in np.unique(voiced // WORD):
            inside = np.flatnonzero((audio > 0) & ((audio.astype(np.int64) - 1) // WORD == i))
            if len(inside) > WORD / 2:
                words.append(Word(inside[0] / RATE, (inside[-1] + 1) / RATE, f" w{i}"))
        detected = self.languages.pop(0) if self.languages else "en"
        return words, language or detected


def fake_vad(audio):
    """Voz donde la muestra no es cero, con cierre a los 500 ms, como el VAD real."""
    voiced = np.flatnonzero(audio)
    if not len(voiced):
        return []
    breaks = np.flatnonzero(np.diff(voiced) >= RATE // 2)
    starts = [voiced[0], *voiced[breaks + 1]]
    ends = [*(voiced[breaks] + 1), voiced[-1] + 1]
    if len(audio) - ends[-1] < RATE // 2:
        ends[-1] = len(audio)
    return list(zip(map(int, starts), map(int, ends)))


def voice(start_s, end_s):
    return np.arange(int(start_s * RATE), int(end_s * RATE), dtype=np.float32) + 1


def silence(seconds):
    return np.zeros(int(seconds * RATE), np.float32)


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def fake(monkeypatch, clock):
    monkeypatch.setattr(stream, "detect_speech", fake_vad)
    return FakeTranscriber(clock)


def play(captions, clock, audio, block_s=0.1):
    """Entrega el audio a tiempo real; si el motor va lento, lo acumulado llega de golpe."""
    out, position, origin = [], 0, clock.now
    while position < len(audio):
        clock.now += block_s
        target = min(len(audio), int((clock.now - origin) * RATE))
        captions.feed(audio[position:target])
        position = target
        if caption := captions.step():
            out.append(caption)
    return out


def wait(captions, clock, seconds):
    out = []
    for _ in range(int(seconds / 0.1)):
        clock.now += 0.1
        if caption := captions.step():
            out.append(caption)
    return out


def test_partial_then_final(fake, clock):
    captions = CaptionStream(fake, PRESET, "en", clock)
    out = play(captions, clock, np.concatenate([voice(0, 2), silence(1)]))
    assert not out[0].final and out[0].partial
    assert [c.final for c in out].count(True) == 1 and out[-1].final
    assert {c.id for c in out} == {out[0].id}
    assert out[-1].committed == "w0 w1 w2 w3 w4" and out[-1].partial == ""


def test_gap_without_data_finalizes(fake, clock):
    captions = CaptionStream(fake, PRESET, "en", clock)
    play(captions, clock, voice(0, 2))
    out = wait(captions, clock, 1.0)
    assert [c.final for c in out].count(True) == 1
    assert out[-1].committed == "w0 w1 w2 w3 w4"
    assert wait(captions, clock, 3.0) == []


def test_speech_after_a_gap_is_a_new_caption(fake, clock):
    captions = CaptionStream(fake, PRESET, "en", clock)
    first = play(captions, clock, voice(0, 2)) + wait(captions, clock, 5)
    second = play(captions, clock, voice(2, 4)) + wait(captions, clock, 1)
    assert second[0].id != first[0].id
    assert second[-1].committed == "w5 w6 w7 w8 w9"


def test_long_speech_is_split(fake, clock):
    captions = CaptionStream(fake, PRESET, "en", clock)
    out = play(captions, clock, np.concatenate([voice(0, 30), silence(1)]))
    assert max(fake.lengths) <= 12
    finals = [c for c in out if c.final]
    assert len(finals) >= 3
    assert " ".join(c.committed for c in finals).split() == [f"w{i}" for i in range(75)]


def test_backlog_is_dropped(fake, clock):
    fake.cost = 3.0
    captions = CaptionStream(fake, PRESET, "en", clock)
    play(captions, clock, np.concatenate([voice(0, 120), silence(1)]))
    assert max(fake.lengths) <= 12
    fake.cost = 20.0
    play(captions, clock, voice(121, 200))
    assert captions.pending_s <= 12


def test_dropped_audio_closes_the_caption(fake, clock):
    captions = CaptionStream(fake, PRESET, "en", clock)
    play(captions, clock, voice(0, 3))
    clock.now += 15
    captions.feed(voice(3, 18))
    caption = captions.step()
    assert caption.final and caption.committed.startswith("w0 w1")


def test_language_is_kept_within_utterance(fake, clock):
    fake.languages = ["es"] * 4 + ["en"] + ["ko"] * 50
    captions = CaptionStream(fake, PRESET, None, clock)
    out = play(captions, clock, np.concatenate([voice(0, 6), silence(1)]))
    locked = fake.requested.index("en")
    assert fake.requested[:locked] == [None] * locked
    assert set(fake.requested[locked:]) == {"en"}
    assert out[-1].language == "en"


def test_short_utterance_reuses_the_last_language(fake, clock):
    captions = CaptionStream(fake, PRESET, None, clock)
    play(captions, clock, np.concatenate([voice(0, 4), silence(1)]))
    fake.requested.clear()
    play(captions, clock, np.concatenate([voice(5, 6), silence(1)]))
    assert set(fake.requested) == {"en"}


def test_noise_emits_nothing(clock):
    class Forbidden:
        def transcribe(self, *_):
            pytest.fail("se ha transcrito ruido")
    noise = np.random.default_rng(1).normal(0, 0.1, RATE * 5).astype(np.float32)
    assert play(CaptionStream(Forbidden(), PRESET, "en", clock), clock, noise) == []


@pytest.mark.parametrize("gain", [1.0, 0.01])
def test_real_speech_even_at_low_volume(transcriber, speech, clock, gain):
    audio = speech("The old man walked slowly towards the station", "en") * gain
    captions = CaptionStream(transcriber, PRESET, None, clock)
    out = play(captions, clock, np.concatenate([audio, silence(1)]))
    assert "towards the station" in " ".join(c.committed for c in out if c.final).lower()


def test_busy_gpu_never_repeats_words(fake, clock):
    fake.cost = 4.5
    captions = CaptionStream(fake, PRESET, "en", clock)
    out = play(captions, clock, np.concatenate([voice(0, 60), silence(1)]))
    shown = " ".join(c.committed for c in out if c.final).split()
    assert shown and len(shown) == len(set(shown))
    numbers = [int(w[1:]) for w in shown]
    assert numbers == sorted(numbers)


def music(seconds, seed=0):
    """Acordes con notas armónicas y ataque de piano: lo que más confunde al detector de voz."""
    rng = np.random.default_rng(seed)
    t = np.arange(int(0.5 * RATE)) / RATE
    notes = []
    for _ in range(int(seconds / 0.5)):
        chord = rng.choice([220, 247, 262, 294, 330, 349, 392, 440, 494, 523], 3, replace=False)
        tone = sum(np.sin(2 * np.pi * f * k * t) / k for f in chord for k in (1, 2, 3))
        notes.append(tone * np.exp(-3 * t))
    audio = np.concatenate(notes)
    return (0.3 * audio / np.abs(audio).max()).astype(np.float32)


@pytest.mark.parametrize("gain", [1.0, 0.02])
def test_music_emits_nothing(transcriber, clock, gain):
    captions = CaptionStream(transcriber, PRESET, None, clock)
    out = play(captions, clock, np.concatenate([music(20) * gain, silence(1)]))
    assert [c.committed for c in out if c.committed] == []


def test_caption_ends_at_a_sentence_end(fake, clock):
    # En un discurso largo, una frase terminada en punto se cierra enseguida aunque la voz siga.
    real = fake.transcribe

    def punctuated(*args):
        words, language = real(*args)
        return [Word(w.start, w.end, w.text + "." if w.text in (" w1", " w12") else w.text) for w in words], language

    fake.transcribe = punctuated
    captions = CaptionStream(fake, PRESET, "en", clock)
    out = play(captions, clock, np.concatenate([voice(0, 8), silence(1)]))
    finals = [c for c in out if c.final]
    assert finals[0].committed.endswith("w12.")  # w1. era una frase demasiado corta
    assert " ".join(c.committed for c in finals).replace(".", "").split() == [f"w{i}" for i in range(20)]
