from collections.abc import Callable

import numpy as np
from scipy.signal import firwin, lfilter

_DECIMATION = 3  # 48 kHz -> 16 kHz


class Resampler:
    """Convierte bloques estéreo float32 de 48 kHz en mono de 16 kHz sin cortes entre bloques."""

    def __init__(self):
        self._taps = firwin(97, 7200, fs=48000)
        self._zi = np.zeros(len(self._taps) - 1)
        self._phase = 0

    def process(self, stereo48k: bytes) -> np.ndarray:
        mono = np.frombuffer(stereo48k, np.float32).reshape(-1, 2).mean(axis=1)
        if not len(mono):
            return np.empty(0, np.float32)
        filtered, self._zi = lfilter(self._taps, 1.0, mono, zi=self._zi)
        out = filtered[self._phase::_DECIMATION]
        self._phase = (self._phase - len(mono)) % _DECIMATION
        return out.astype(np.float32)


def to_stereo48k(rate: int, channels: int) -> Callable[[bytes], bytes]:
    """Adapta el formato del dispositivo (p. ej. 44,1 kHz o 5.1) al que espera Resampler."""
    position = 0.0  # instante de la próxima muestra de salida, en muestras de entrada
    last = np.zeros(1, np.float32)

    def adapt(data: bytes) -> bytes:
        nonlocal position, last
        mono = np.frombuffer(data, np.float32)
        mono = mono[:len(mono) // channels * channels].reshape(-1, channels).mean(axis=1)
        if not len(mono):
            return b""
        if rate != 48000:
            # last ocupa el índice -1: permite interpolar entre bloques.
            step = rate / 48000
            at = np.arange(position, len(mono) - 1 + 1e-9, step)
            extended = np.concatenate([last, mono])
            last = mono[-1:].copy()
            position = (at[-1] + step if len(at) else position) - len(mono)
            mono = np.interp(at + 1, np.arange(len(extended)), extended)
        return np.repeat(mono.astype(np.float32), 2).tobytes()

    return adapt
