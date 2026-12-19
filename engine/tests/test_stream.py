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
        self.lengths, self.requested, self.hints = [], [], []

    def transcribe(self, audio, language, beam_size, prompt, current=None, switch_p=0.5):
        self.lengths.append(len(audio) / RATE)
        self.requested.append(language)
        self.hints.append((current, switch_p))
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


def test_short_utterance_needs_more_certainty_to_change_language(fake, clock):
    captions = CaptionStream(fake, PRESET, None, clock)
    play(captions, clock, np.concatenate([voice(0, 4), silence(1)]))
    fake.hints.clear()
    play(captions, clock, np.concatenate([voice(5, 6), silence(1)]))
    assert set(fake.hints) == {("en", stream.SHORT_SWITCH_P)}


def test_a_repeated_sentence_is_dropped(fake, clock):
    real = fake.transcribe
    said = [" it was never about the money", " it was never about the money", " no", " no"]

    def scripted(audio, *args, **kwargs):
        words, language = real(audio, *args, **kwargs)
        if not words:
            return [], language
        sentence = int(audio[audio > 0][0] / RATE // 2)  # cada frase empieza a los 0, 2, 4 y 6 s
        return [Word(words[0].start, words[-1].end, said[sentence])], language

    fake.transcribe = scripted
    captions = CaptionStream(fake, Preset(step_s=0.4, beam_size=1), "en", clock)
    finals = []
    for start in (0, 2, 4, 6):  # cuatro frases sueltas de 0,5 s
        finals += [c.committed for c in play(captions, clock, np.concatenate(
            [voice(start, start + 0.5), silence(1.5)])) if c.final]
    assert finals[0] == "it was never about the money"
    assert "it was never about the money" not in finals[1:]
    assert finals.count("no") == 2  # lo corto sí se repite de verdad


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

    def punctuated(*args, **kwargs):
        words, language = real(*args, **kwargs)
        return [Word(w.start, w.end, w.text + "." if w.text in (" w1", " w12") else w.text) for w in words], language

    fake.transcribe = punctuated
    captions = CaptionStream(fake, PRESET, "en", clock)
    out = play(captions, clock, np.concatenate([voice(0, 8), silence(1)]))
    finals = [c for c in out if c.final]
    assert finals[0].committed.endswith("w12.")  # w1. era una frase demasiado corta
    assert " ".join(c.committed for c in finals).replace(".", "").split() == [f"w{i}" for i in range(20)]


def test_closing_pass_rewrites_the_caption_with_more_beam(fake, clock):
    real, beams = fake.transcribe, []

    def tagged(audio, language, beam_size, prompt, **kwargs):
        beams.append(beam_size)
        words, detected = real(audio, language, beam_size, prompt, **kwargs)
        if beam_size == 5:  # el texto definitivo sale de la pasada con más beam
            words = [Word(w.start, w.end, w.text.upper()) for w in words]
        return words, detected

    fake.transcribe = tagged
    captions = CaptionStream(fake, Preset(step_s=0.4, beam_size=1, final_beam=5), "en", clock)
    out = play(captions, clock, np.concatenate([voice(0, 2), silence(1), voice(3, 4.2), silence(1)]))
    finals = [c.committed for c in out if c.final]
    assert finals == ["W0 W1 W2 W3 W4", "W8 W9"]
    assert beams.count(5) == 2 and set(beams) == {1, 5}
    assert all(not c.partial.isupper() for c in out if c.partial)  # lo provisional sigue con beam 1


def words(*texts):
    return [Word(i * 0.3, i * 0.3 + 0.2, f" {t}") for i, t in enumerate(texts)]


@pytest.mark.parametrize("said, shown", [
    ("de la estación de la estación de la estación de la estación", "de la estación de la estación"),
    ("no no no no no no", "no no no"),
    ("I said get in the car", "I said get in the car"),
    ("very very good", "very very good"),
])
def test_loops_are_trimmed(said, shown):
    assert stream._join(stream._without_loops(words(*said.split()))) == shown


def test_a_repeated_filler_is_dropped(fake, clock):
    real = fake.transcribe

    def thanks(*args, **kwargs):
        found, language = real(*args, **kwargs)
        return ([Word(found[0].start, found[-1].end, " Gracias.")] if found else []), language

    fake.transcribe = thanks
    captions = CaptionStream(fake, PRESET, "es", clock)
    finals = []
    for start in (0, 2, 4):
        finals += [c.committed for c in play(captions, clock, np.concatenate(
            [voice(start, start + 0.5), silence(1.5)])) if c.final]
    assert [f for f in finals if f] == ["Gracias."]


def test_one_noisy_sentence_does_not_change_the_session_language(fake, clock):
    captions = CaptionStream(fake, PRESET, None, clock)
    for start, scores in ((0, {"es": 0.95, "en": 0.05}), (5, {"es": 0.9, "en": 0.1}),
                          (10, {"es": 0.2, "en": 0.8})):  # la tercera, con explosiones
        fake.language_scores = scores
        fake.languages = [max(scores, key=scores.get)] * 50
        play(captions, clock, np.concatenate([voice(start, start + 3), silence(2)]))
    fake.hints.clear()
    play(captions, clock, np.concatenate([voice(15, 16), silence(1)]))
    assert {current for current, _ in fake.hints} == {"es"}


MUSIC = 1e7  # «música»: desplaza cada muestra fuera de lo que el VAD falso oye como voz


def music_vad(audio):
    return fake_vad(np.where(audio < MUSIC / 10, audio, 0))


class Unmix:
    """Separador falso que quita la «música»."""

    def __call__(self, audio):
        return np.where(audio >= MUSIC, audio - MUSIC, audio).astype(np.float32)


class Doubler:
    """Separador falso que deja la voz audible pero cambia sus muestras."""

    def __call__(self, audio):
        return audio * 2


def test_voice_under_music_is_transcribed_from_the_separated_track(monkeypatch, clock):
    monkeypatch.setattr(stream, "detect_speech", music_vad)
    fake = FakeTranscriber(clock)
    captions = CaptionStream(fake, PRESET, "en", clock, separator=Unmix())
    out = play(captions, clock, np.concatenate([voice(0, 2) + MUSIC, silence(1)]))
    assert out and out[-1].final and out[-1].committed == "w0 w1 w2 w3 w4"


def test_audible_voice_is_transcribed_from_the_original(monkeypatch, clock):
    monkeypatch.setattr(stream, "detect_speech", music_vad)
    fake = FakeTranscriber(clock)
    captions = CaptionStream(fake, PRESET, "en", clock, separator=Doubler())
    out = play(captions, clock, np.concatenate([voice(0, 2), silence(1)]))
    assert out and out[-1].committed == "w0 w1 w2 w3 w4"
