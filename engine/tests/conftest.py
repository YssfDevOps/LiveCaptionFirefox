import base64
import functools
import subprocess

import numpy as np
import pytest

# La voz se sintetiza en memoria y llega por stdout: no se crea ningún archivo.
_TTS = """
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{text}'))
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice = $synth.GetInstalledVoices() | Where-Object {{ $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq '{lang}' }} | Select-Object -First 1
$synth.SelectVoice($voice.VoiceInfo.Name)
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, 'Sixteen', 'Mono')
$stream = New-Object IO.MemoryStream
$synth.SetOutputToAudioStream($stream, $format)
$synth.Speak($text)
[Console]::Out.Write([Convert]::ToBase64String($stream.ToArray()))
"""


@functools.cache
def synthesize(text: str, lang: str) -> np.ndarray:
    script = _TTS.format(text=base64.b64encode(text.encode()).decode(), lang=lang)
    encoded = base64.b64encode(script.encode("utf-16-le")).decode()
    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-EncodedCommand", encoded],
        capture_output=True, check=True, creationflags=subprocess.CREATE_NO_WINDOW,
    )
    pcm = np.frombuffer(base64.b64decode(result.stdout), dtype=np.int16)
    audio = pcm.astype(np.float32) / 32768
    audio.setflags(write=False)
    return audio


@pytest.fixture(scope="session")
def speech():
    return synthesize


@pytest.fixture(scope="session")
def transcriber():
    from livecaptions.transcriber import Transcriber

    return Transcriber("large-v3-turbo")
