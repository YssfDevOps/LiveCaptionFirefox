"""Mide el retraso de extremo a extremo a tiempo real con el modelo en la GPU.

Uso: python tests/latency.py   (desde engine/). La voz es sintética y se genera en memoria.
"""
import base64
import json
import re
import statistics
import subprocess
import sys
import time

import numpy as np

sys.path.insert(0, ".")
from livecaptions.config import PRESETS, SAMPLE_RATE  # noqa: E402
from livecaptions.stream import CaptionStream  # noqa: E402
from livecaptions.transcriber import Transcriber  # noqa: E402

TEXTS = {
    "en": [
        "I never thought we would make it this far, but here we are.",
        "The storm is getting closer, and we need to find shelter before nightfall.",
        "Do you remember the house by the lake where we spent every summer?",
        "Nobody knows what happened to the old captain after the war.",
        "Listen to me carefully, because I am only going to say this once.",
    ],
    "es": [
        "Nunca pensé que llegaríamos tan lejos, pero aquí estamos.",
        "La tormenta se acerca y tenemos que encontrar refugio antes de que anochezca.",
        "¿Te acuerdas de la casa junto al lago donde pasábamos todos los veranos?",
        "Nadie sabe qué le pasó al viejo capitán después de la guerra.",
        "Escúchame con atención, porque solo te lo voy a decir una vez.",
    ],
}
PAUSE_S = 0.8
CHUNK_S = 0.02

_TTS = """
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{text}'))
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice = $synth.GetInstalledVoices() | Where-Object {{ $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq '{lang}' }} | Select-Object -First 1
$synth.SelectVoice($voice.VoiceInfo.Name)
$words = New-Object System.Collections.ArrayList
$synth.add_SpeakProgress({{ param($s, $e) [void]$words.Add(@{{ text = $e.Text; start = $e.AudioPosition.TotalSeconds }}) }})
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, 'Sixteen', 'Mono')
$stream = New-Object IO.MemoryStream
$synth.SetOutputToAudioStream($stream, $format)
$synth.Speak($text)
[Console]::Out.Write((@{{ audio = [Convert]::ToBase64String($stream.ToArray()); words = $words }} | ConvertTo-Json -Compress -Depth 4))
"""


def speak(text: str, lang: str):
    script = _TTS.format(text=base64.b64encode(text.encode()).decode(), lang=lang)
    out = subprocess.run(["powershell.exe", "-NoProfile", "-EncodedCommand",
                          base64.b64encode(script.encode("utf-16-le")).decode()],
                         capture_output=True, check=True, creationflags=subprocess.CREATE_NO_WINDOW).stdout
    data = json.loads(out)
    audio = np.frombuffer(base64.b64decode(data["audio"]), np.int16).astype(np.float32) / 32768
    return audio, [(w["text"], w["start"]) for w in data["words"]]


def program(lang: str):
    """Audio completo y (palabra, fin en segundos) de cada palabra de referencia."""
    parts, truth, starts, offset = [], [], [], 1.0
    parts.append(np.zeros(SAMPLE_RATE, np.float32))
    for sentence in TEXTS[lang]:
        audio, words = speak(sentence, lang)
        starts.append(offset + words[0][1])
        for i, (text, start) in enumerate(words):
            end = words[i + 1][1] if i + 1 < len(words) else len(audio) / SAMPLE_RATE - 0.1
            truth.append((text, offset + start, offset + end))
        parts += [audio, np.zeros(int(PAUSE_S * SAMPLE_RATE), np.float32)]
        offset += len(audio) / SAMPLE_RATE + PAUSE_S
    parts.append(np.zeros(2 * SAMPLE_RATE, np.float32))
    return np.concatenate(parts), truth, starts


def words_of(text: str) -> list[str]:
    return re.findall(r"\w+", text.casefold())


def wer(reference: list[str], hypothesis: list[str]) -> float:
    d = list(range(len(hypothesis) + 1))
    for i, r in enumerate(reference, 1):
        prev, d[0] = d[0], i
        for j, h in enumerate(hypothesis, 1):
            prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (r != h))
    return d[-1] / len(reference)


def run(transcriber, preset: str, lang: str, audio, truth, starts):
    stream = CaptionStream(transcriber, PRESETS[preset], None)
    started = time.monotonic()
    fed, events, finals = 0, [], {}
    while fed < len(audio):
        target = min(len(audio), int((time.monotonic() - started) * SAMPLE_RATE))
        stream.feed(audio[fed:target])
        fed = target
        if caption := stream.step():
            events.append((time.monotonic() - started, caption))
            if caption.final:
                finals[caption.id] = caption.committed
        time.sleep(CHUNK_S)

    # Primer texto de cada frase: primer subtítulo nuevo después de que empiece a hablar.
    first_partial, seen = [], set()
    for start in starts:
        t, caption = next((t, c) for t, c in events if t > start and c.id not in seen)
        seen.update(c.id for tt, c in events if tt <= t)
        first_partial.append(t - start)
    # Momento en que cada palabra de referencia aparece confirmada (por posición).
    commit_delays, done, confirmed = [], {}, 0
    for t, caption in events:
        done[caption.id] = len(words_of(caption.committed))
        total = sum(done.values())
        while confirmed < min(total, len(truth)):
            commit_delays.append(t - truth[confirmed][2])
            confirmed += 1
    hypothesis = [w for i in sorted(finals) for w in words_of(finals[i])]
    reference = [w for text, _, _ in truth for w in words_of(text)]
    return {
        "first_partial_median_s": round(statistics.median(first_partial), 2),
        "first_partial_max_s": round(max(first_partial), 2),
        "commit_median_s": round(statistics.median(commit_delays), 2),
        "commit_p95_s": round(sorted(commit_delays)[int(0.95 * (len(commit_delays) - 1))], 2),
        "wer": round(wer(reference, hypothesis), 3),
        "text": " ".join(hypothesis),
    }


def main():
    transcriber = Transcriber("large-v3-turbo")
    results = {}
    for lang in TEXTS:
        audio, truth, starts = program(lang)
        for preset in PRESETS:
            results[f"{lang}/{preset}"] = run(transcriber, preset, lang, audio, truth, starts)
            print(lang, preset, {k: v for k, v in results[f"{lang}/{preset}"].items() if k != "text"},
                  flush=True)
    print(json.dumps(results, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
