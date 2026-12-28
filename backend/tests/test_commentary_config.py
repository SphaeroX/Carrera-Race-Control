import pytest
from pydantic import ValidationError

from app.config import AppConfig


def config(monkeypatch, value: str | None) -> AppConfig:
    monkeypatch.delenv("COMMENTARY_LANG", raising=False)
    if value is not None:
        monkeypatch.setenv("COMMENTARY_LANG", value)
    return AppConfig(_env_file=None)


def test_commentary_lang_accepts_german_and_knows_when_it_was_set(monkeypatch):
    german = config(monkeypatch, "de")
    assert german.commentary_lang == "de" and german.commentary_lang_explicit
    # the default spelled out is still a choice; unset and empty are not
    assert config(monkeypatch, "it").commentary_lang_explicit
    assert not config(monkeypatch, None).commentary_lang_explicit
    assert not config(monkeypatch, "").commentary_lang_explicit


def test_unknown_commentary_lang_is_rejected(monkeypatch):
    with pytest.raises(ValidationError):
        config(monkeypatch, "fr")
