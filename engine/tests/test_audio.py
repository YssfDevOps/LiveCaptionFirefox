import numpy as np
import pytest

from livecaptions.audio import Resampler, to_stereo48k


def tone(freq, rate, seconds=1.0, channels=2):
    t = np.arange(int(rate * seconds)) / rate
    return np.repeat(np.sin(2 * np.pi * freq * t)[:, None], channels, axis=1).astype(np.float32)


def test_chunked_equals_whole():
    audio = tone(440, 48000)
    whole = Resampler().process(audio.tobytes())
    r = Resampler()
    # 481 no es múltiplo de 3: obliga a conservar la fase del diezmado.
    for size in (480, 481):
        r = Resampler()
        chunks = [r.process(audio[i:i + size].tobytes()) for i in range(0, len(audio), size)]
        np.testing.assert_allclose(np.concatenate(chunks), whole, atol=1e-5)


def test_length_is_one_third():
    out = Resampler().process(tone(440, 48000).tobytes())
    assert out.dtype == np.float32 and out.shape == (16000,)


def test_keeps_speech_band_and_removes_aliases():
    speech_band = Resampler().process(tone(3000, 48000).tobytes())[1000:]
    above_nyquist = Resampler().process(tone(12000, 48000).tobytes())[1000:]
    assert np.abs(speech_band).max() == pytest.approx(1, abs=0.05)
    assert np.abs(above_nyquist).max() < 0.01


def test_empty_input():
    assert Resampler().process(b"").shape == (0,)


def test_surround_44100_becomes_stereo_48000():
    adapt = to_stereo48k(44100, 6)
    audio = tone(440, 44100, channels=6)
    out = b"".join(adapt(audio[i:i + 441].tobytes()) for i in range(0, 44100, 441))
    stereo = np.frombuffer(out, np.float32).reshape(-1, 2)
    assert abs(len(stereo) - 48000) <= 2
    spectrum = np.abs(np.fft.rfft(stereo[:, 0]))
    assert np.argmax(spectrum) * 48000 / len(stereo) == pytest.approx(440, abs=2)
