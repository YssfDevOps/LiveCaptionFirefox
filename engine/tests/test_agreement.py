from livecaptions.agreement import LocalAgreement
from livecaptions.transcriber import Word


def W(*texts, start=0.0):
    return [Word(start + i, start + i + 1, t) for i, t in enumerate(texts)]


def texts(result):
    return tuple([w.text for w in part] for part in result)


def test_commits_common_prefix():
    la = LocalAgreement()
    assert texts(la.update(W("I", "want", "two"))) == ([], ["I", "want", "two"])
    assert texts(la.update(W("I", "want", "to", "go"))) == (["I", "want"], ["to", "go"])


def test_ignores_case_and_punctuation():
    la = LocalAgreement()
    la.update(W("Hello", "there"))
    assert texts(la.update(W("hello,", "there.")))[0] == ["hello,", "there."]


def test_committed_never_changes():
    la = LocalAgreement()
    la.update(W("a", "b"))
    la.update(W("a", "b"))
    assert texts(la.update(W("x", "b", "c")))[0] == []


def test_timestamp_jitter_does_not_repeat_a_committed_word():
    la = LocalAgreement()
    la.update(W("a", "b"))
    la.update(W("a", "b"))
    later = [Word(0, 1, "a"), Word(1.6, 2.6, "b"), Word(2.6, 3, "c")]
    assert texts(la.update(later)) == ([], ["c"])


def test_genuine_repetition_is_kept():
    la = LocalAgreement()
    la.update(W("no"))
    la.update(W("no"))
    assert texts(la.update(W("no", "no"))) == ([], ["no"])


def test_flush_returns_pending_once():
    la = LocalAgreement()
    la.update(W("a", "b"))
    assert [w.text for w in la.flush()] == ["a", "b"]
    assert la.flush() == []
