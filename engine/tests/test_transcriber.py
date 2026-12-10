import pytest

from livecaptions.transcriber import Transcriber


def test_english_on_gpu(transcriber, speech):
    audio = speech("The quick brown fox jumps over the lazy dog", "en")
    words, lang = transcriber.transcribe(audio, None, 1, "")
    assert lang == "en"
    assert "brown fox" in "".join(w.text for w in words).lower()
    assert 0 <= words[0].start < words[-1].end <= len(audio) / 16000 + 0.1


def test_fixed_spanish(transcriber, speech):
    words, lang = transcriber.transcribe(
        speech("Mañana iremos a la playa con los niños", "es"), "es", 1, "")
    assert lang == "es"
    assert "playa" in "".join(w.text for w in words).lower()


def test_missing_model_names_setup_script():
    with pytest.raises(FileNotFoundError, match="setup.ps1"):
        Transcriber("no-existe")
