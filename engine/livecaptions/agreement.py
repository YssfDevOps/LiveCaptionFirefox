import unicodedata

from .transcriber import Word


def _normalize(text: str) -> str:
    return "".join(c for c in text.casefold() if unicodedata.category(c)[0] in "LNM")


class LocalAgreement:
    """Confirma una palabra cuando dos pasadas seguidas coinciden en ella.

    Los tiempos de las palabras deben tener el mismo origen en todas las pasadas.
    """

    def __init__(self):
        self._last: Word | None = None
        self._pending: list[Word] = []

    def _after_committed(self, words: list[Word]) -> list[Word]:
        last = self._last
        if last is None:
            return words
        fresh = [w for w in words if (w.start + w.end) / 2 > last.end]
        # Los tiempos bailan entre pasadas: la última confirmada puede volver algo desplazada.
        if fresh and fresh[0].start < last.end and _normalize(fresh[0].text) == _normalize(last.text):
            fresh = fresh[1:]
        return fresh

    def update(self, words: list[Word]) -> tuple[list[Word], list[Word]]:
        fresh = self._after_committed(words)
        agreed = 0
        for old, new in zip(self._pending, fresh):
            if _normalize(old.text) != _normalize(new.text):
                break
            agreed += 1
        committed, self._pending = fresh[:agreed], fresh[agreed:]
        if committed:
            self._last = committed[-1]
        return committed, list(self._pending)

    def flush(self) -> list[Word]:
        pending, self._pending = self._pending, []
        if pending:
            self._last = pending[-1]
        return pending
