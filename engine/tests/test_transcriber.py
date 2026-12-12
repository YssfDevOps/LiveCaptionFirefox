import numpy as np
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


def stub(probabilities):
    """Transcriber con un modelo falso que solo dice qué idiomas oye."""
    class Info:
        language = None

    class Model:
        def detect_language(self, audio):
            return probabilities[0][0], probabilities[0][1], probabilities

        def transcribe(self, audio, language, **_):
            self.language = Info.language = language
            return iter(()), Info()

    transcriber = Transcriber.__new__(Transcriber)
    transcriber._model = Model()
    return transcriber


AUDIO = np.zeros(16000, np.float32)


def test_auto_only_chooses_english_or_spanish():
    # Con música de fondo Whisper puede dudar entre idiomas que no están en el vídeo.
    transcriber = stub([("pt", 0.6), ("es", 0.3), ("en", 0.1)])
    assert transcriber.transcribe(AUDIO, None, 1, "")[1] == "es"


@pytest.mark.parametrize("probabilities, switch_p, expected", [
    ([("ja", 0.9), ("es", 0.06), ("en", 0.04)], 0.5, "en"),   # un personaje habla japonés
    ([("es", 0.7), ("en", 0.3)], 0.5, "es"),                 # español claro: cambia
    ([("es", 0.7), ("en", 0.3)], 0.8, "en"),                 # frase corta: hace falta más
    ([("es", 0.9), ("en", 0.1)], 0.8, "es"),
])
def test_language_has_inertia(probabilities, switch_p, expected):
    transcriber = stub(probabilities)
    assert transcriber.transcribe(AUDIO, None, 1, "", current="en", switch_p=switch_p)[1] == expected


class _W:
    def __init__(self, word, probability):
        self.word, self.probability, self.start, self.end = word, probability, 0.0, 0.1


@pytest.mark.parametrize("probabilities, kept", [
    ((0.9, 0.95, 0.9), 3),     # frase clara
    ((0.98, 0.2, 0.98), 2),    # una palabra dudosa se quita
    ((0.5, 0.4, 0.6), 0),      # voces de fondo: toda la frase es dudosa
])
def test_low_confidence_words_and_sentences_are_dropped(probabilities, kept):
    from livecaptions.transcriber import confident_words
    words = [_W(f" w{i}", p) for i, p in enumerate(probabilities)]
    assert len(confident_words(words)) == kept
