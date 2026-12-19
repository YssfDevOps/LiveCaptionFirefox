import numpy as np

from livecaptions.config import SAMPLE_RATE
from livecaptions.separation import VoiceTrack, _istft, _stft, CHUNK


class Halver:
    """Separador falso: la «voz» es la mitad de la señal. Cuenta cuánto audio procesa."""

    def __init__(self):
        self.seen = 0

    def __call__(self, audio):
        self.seen += len(audio)
        return audio * 0.5


def test_stft_round_trip_keeps_the_signal():
    # La red solo ve hasta ~17,6 kHz: con tonos por debajo, ida y vuelta deja la señal igual.
    t = np.arange(CHUNK) / 44100
    tone = sum(np.sin(2 * np.pi * f * t) for f in (220, 1000, 4500)).astype(np.float32) * 0.2
    x = np.stack([tone, tone * 0.5])
    back = _istft(_stft(x), CHUNK)
    assert np.abs(back[:, 4000:-4000] - x[:, 4000:-4000]).max() < 1e-3


def test_voice_track_only_redoes_the_end():
    fake = Halver()
    track = VoiceTrack(fake)
    audio = np.random.default_rng(1).normal(0, 0.1, 20 * SAMPLE_RATE).astype(np.float32)
    first = track.update(audio[:8 * SAMPLE_RATE], 0)
    assert np.allclose(first, audio[:8 * SAMPLE_RATE] * 0.5)
    fake.seen = 0
    second = track.update(audio[:8 * SAMPLE_RATE + 6400], 0)  # 0,4 s nuevos
    assert np.allclose(second, audio[:8 * SAMPLE_RATE + 6400] * 0.5)
    assert fake.seen <= 7 * SAMPLE_RATE  # una ventana, no los 8,4 s


def test_voice_track_follows_the_buffer_when_its_start_is_dropped():
    track = VoiceTrack(Halver())
    audio = np.arange(10 * SAMPLE_RATE, dtype=np.float32)
    track.update(audio[:6 * SAMPLE_RATE], 0)
    out = track.update(audio[3 * SAMPLE_RATE:9 * SAMPLE_RATE], 3 * SAMPLE_RATE)
    assert np.allclose(out, audio[3 * SAMPLE_RATE:9 * SAMPLE_RATE] * 0.5)
    out = track.update(audio[2 * SAMPLE_RATE:4 * SAMPLE_RATE], 2 * SAMPLE_RATE)  # no encaja: se rehace
    assert np.allclose(out, audio[2 * SAMPLE_RATE:4 * SAMPLE_RATE] * 0.5)
