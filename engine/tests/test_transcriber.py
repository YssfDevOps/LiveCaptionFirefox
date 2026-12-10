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


@pytest.mark.parametrize("text,no_speech,logprob,ratio,keep", [
    (" Hello there.", 0.1, -0.3, 1.2, True),
    (" Hello there.", 0.8, -1.5, 1.2, False),   # Whisper cree que no hay voz y duda
    (" Hello there.", 0.8, -0.3, 1.2, True),    # dice que no hay voz, pero está seguro del texto
    (" la la la la la la la la la", 0.1, -0.3, 3.0, False),  # bucle repetido
    (" Thanks for watching!", 0.1, -0.3, 1.0, False),
    (" ¡Gracias por ver el video!", 0.1, -0.3, 1.0, False),
    (" Subtítulos realizados por la comunidad de Amara.org", 0.1, -0.3, 1.0, False),
    (" 시청해 주셔서 감사합니다", 0.1, -0.3, 1.0, False),
])
def test_keep_segment(text, no_speech, logprob, ratio, keep):
    from livecaptions.transcriber import keep_segment
    assert keep_segment(text, no_speech, logprob, ratio) is keep
