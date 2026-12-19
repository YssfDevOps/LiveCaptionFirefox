"""Separa la voz de la música y los efectos (MDX-Net, modelo Kim_Vocal_2) antes de Whisper.

Con música fuerte y voz baja, el detector de voz no oía nada y Whisper tampoco. La red trabaja a
44,1 kHz en trozos de ~5,9 s; aquí entra y sale mono de 16 kHz.
"""
import numpy as np
from scipy import fft as sfft
from scipy.signal import resample_poly

from .config import SAMPLE_RATE, model_dir

N_FFT, HOP, DIM_F, DIM_T = 7680, 1024, 3072, 256
CHUNK = HOP * (DIM_T - 1)  # muestras a 44,1 kHz por pasada de la red
TRIM = N_FFT // 2
COMPENSATE = 1.009  # ganancia con la que se entrenó el modelo
MODEL = "kim-vocal-2"
_WINDOW = np.hanning(N_FFT + 1)[:-1].astype(np.float32)  # periódica, como torch.hann_window
_UP, _DOWN = 441, 160  # 16 kHz <-> 44,1 kHz
WINDOW_S = (CHUNK - 2 * TRIM) / 44100  # audio útil de una pasada, en segundos


def _stft(x: np.ndarray) -> np.ndarray:
    """(c, CHUNK) -> (2c, DIM_F, DIM_T): parte real e imaginaria de cada canal."""
    pad = np.pad(x, ((0, 0), (N_FFT // 2, N_FFT // 2)), mode="reflect")
    frames = np.lib.stride_tricks.sliding_window_view(pad, N_FFT, axis=1)[:, ::HOP] * _WINDOW
    spec = sfft.rfft(frames, axis=2, workers=-1)[:, :, :DIM_F].transpose(0, 2, 1)
    return np.stack([spec.real, spec.imag], axis=1).reshape(-1, DIM_F, spec.shape[2]).astype(np.float32)


_BLOCKS = -(-N_FFT // HOP)  # bloques de HOP muestras que ocupa una ventana


def _overlap_add(frames: np.ndarray) -> np.ndarray:
    """(..., count, N_FFT) -> (..., HOP * (count - 1) + N_FFT), sumando ventanas solapadas."""
    *lead, count, _ = frames.shape
    padded = np.zeros((*lead, count, _BLOCKS * HOP), frames.dtype)
    padded[..., :N_FFT] = frames
    blocks = padded.reshape(*lead, count, _BLOCKS, HOP)
    out = np.zeros((*lead, count + _BLOCKS - 1, HOP), frames.dtype)
    for k in range(_BLOCKS):
        out[..., k:k + count, :] += blocks[..., :, k, :]
    return out.reshape(*lead, -1)[..., :HOP * (count - 1) + N_FFT]


def _istft(spec: np.ndarray, length: int) -> np.ndarray:
    spec = spec.reshape(-1, 2, DIM_F, spec.shape[-1])
    full = np.zeros((spec.shape[0], N_FFT // 2 + 1, spec.shape[3]), np.complex64)
    full[:, :DIM_F] = spec[:, 0] + 1j * spec[:, 1]
    frames = sfft.irfft(full.transpose(0, 2, 1), n=N_FFT, axis=2, workers=-1).astype(np.float32) * _WINDOW
    count = frames.shape[1]
    out = _overlap_add(frames)
    norm = _overlap_add(np.broadcast_to(_WINDOW ** 2, (count, N_FFT)))
    out /= np.maximum(norm, 1e-8)
    return out[:, N_FFT // 2:N_FFT // 2 + length]


class Separator:
    def __init__(self, session=None):
        if session is None:
            import onnxruntime as ort
            ort.set_default_logger_severity(3)
            path = model_dir(MODEL) / "Kim_Vocal_2.onnx"
            if not path.is_file():
                raise FileNotFoundError(f"Falta el separador de voz ({path.name}). Ejecuta scripts/setup.ps1")
            session = ort.InferenceSession(str(path), providers=[
                ("CUDAExecutionProvider", {"cudnn_conv_algo_search": "HEURISTIC"}), "CPUExecutionProvider"])
        self._session = session
        self(np.zeros(SAMPLE_RATE, np.float32))  # la primera pasada en la GPU tarda unos segundos

    def _voice44(self, mono: np.ndarray) -> np.ndarray:
        """(n,) a 44,1 kHz, n <= CHUNK - 2*TRIM -> voz (n,).

        La red espera estéreo: se le da el mismo canal dos veces y se promedian sus dos salidas
        ya en el espectro, así cada transformada se hace una sola vez."""
        n = len(mono)
        chunk = np.zeros((1, CHUNK), np.float32)
        chunk[0, TRIM:TRIM + n] = mono
        spec = _stft(chunk)
        out = self._session.run(None, {"input": np.concatenate([spec, spec])[None]})[0][0]
        return _istft((out[:2] + out[2:]) / 2, CHUNK)[0, TRIM:TRIM + n] * COMPENSATE

    def __call__(self, audio: np.ndarray) -> np.ndarray:
        """Voz de `audio` (mono 16 kHz), de la misma longitud."""
        if not len(audio):
            return audio
        up = resample_poly(audio, _UP, _DOWN).astype(np.float32)
        step = CHUNK - 2 * TRIM
        parts = []
        for start in range(0, len(up), step):
            piece = up[start:start + step]
            parts.append(self._voice44(piece))
        voice = resample_poly(np.concatenate(parts), _DOWN, _UP).astype(np.float32)
        out = np.zeros(len(audio), np.float32)
        out[:min(len(voice), len(audio))] = voice[:len(audio)]
        return out


class VoiceTrack:
    """Mantiene la voz separada del búfer del stream sin repetir todo en cada paso: solo se
    rehace la última ventana, que es la única que ha cambiado (y la que tenía peor contexto)."""

    REDO_S = 2.0  # se rehacen los últimos segundos: al borde de una ventana la red acierta menos

    def __init__(self, separator: Separator):
        self._separator = separator
        self._voice = np.empty(0, np.float32)
        self._base = 0

    def update(self, audio: np.ndarray, base: int) -> np.ndarray:
        """Voz de `audio`, cuyo primer valor es la muestra absoluta `base`."""
        end = base + len(audio)
        if self._base < base:  # el stream descartó el principio
            self._voice = self._voice[base - self._base:]
            self._base = base
        if self._base != base:
            self._voice, self._base = np.empty(0, np.float32), base
        valid = min(len(self._voice) - int(self.REDO_S * SAMPLE_RATE), len(audio))
        redo_from = base + max(valid, 0)
        # Con contexto antes de lo que se rehace: una ventana de la red que acaba al final.
        context_from = min(redo_from, max(base, end - int(WINDOW_S * SAMPLE_RATE)))
        fresh = self._separator(audio[context_from - base:])[redo_from - context_from:]
        self._voice = np.concatenate([self._voice[:redo_from - base], fresh])
        return self._voice
