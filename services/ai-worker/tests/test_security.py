from __future__ import annotations

import pytest
from pydantic import ValidationError

from studyos_ai_worker.config import WorkerSettings
from studyos_ai_worker.security import verify_service_token


def test_default_app_env_is_production_and_fails_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("APP_ENV", raising=False)
    monkeypatch.delenv("INTERNAL_SERVICE_TOKEN", raising=False)
    with pytest.raises(ValidationError):
        WorkerSettings(_env_file=None)


def test_prod_rejects_empty_or_short_token() -> None:
    with pytest.raises(ValidationError):
        WorkerSettings(APP_ENV="production", INTERNAL_SERVICE_TOKEN="")

    with pytest.raises(ValidationError):
        WorkerSettings(APP_ENV="production", INTERNAL_SERVICE_TOKEN="short-token-123")

    with pytest.raises(ValidationError):
        WorkerSettings(APP_ENV="staging", INTERNAL_SERVICE_TOKEN="x" * 23)

    with pytest.raises(ValidationError):
        WorkerSettings(APP_ENV="production", INTERNAL_SERVICE_TOKEN="   " + " " * 30)

    with pytest.raises(ValidationError):
        WorkerSettings(APP_ENV="production", INTERNAL_SERVICE_TOKEN="   " + "x" * 23 + "   ")


def test_prod_accepts_strong_token() -> None:
    token = "s" * 24
    settings = WorkerSettings(APP_ENV="production", INTERNAL_SERVICE_TOKEN=f"  {token}  ")
    assert settings.APP_ENV == "production"
    assert settings.INTERNAL_SERVICE_TOKEN == token
    assert token not in repr(settings)


def test_overlap_must_be_less_than_target() -> None:
    with pytest.raises(ValidationError):
        WorkerSettings(APP_ENV="test", CHUNK_TARGET_TOKENS=100, CHUNK_OVERLAP_TOKENS=100)


def test_chunk_target_and_step_floor_enforced() -> None:
    with pytest.raises(ValidationError):
        WorkerSettings(APP_ENV="test", CHUNK_TARGET_TOKENS=16, CHUNK_OVERLAP_TOKENS=0)

    with pytest.raises(ValidationError):
        WorkerSettings(APP_ENV="test", CHUNK_TARGET_TOKENS=100, CHUNK_OVERLAP_TOKENS=80)


def test_verify_service_token_missing_and_bad_and_valid() -> None:
    secret = "super-secret-internal-token-12345"

    assert verify_service_token(secret, header_token=None, authorization=None) is False
    assert verify_service_token(secret, header_token="", authorization=None) is False
    assert verify_service_token(secret, header_token="wrong-token", authorization=None) is False
    assert verify_service_token(secret, header_token=None, authorization="Basic abc") is False
    assert verify_service_token(secret, header_token=None, authorization="Bearer ") is False
    assert verify_service_token(secret, header_token=None, authorization="Bearer wrong") is False

    # Valid via X-Internal-Service-Token or Bearer header.
    assert verify_service_token(secret, header_token=secret, authorization=None) is True
    assert verify_service_token(secret, header_token=None, authorization=f"Bearer {secret}") is True
    assert verify_service_token(secret, header_token=None, authorization=f"bearer {secret}") is True

    # Conflicting dual headers must fail closed.
    assert verify_service_token(secret, header_token=secret, authorization="Bearer wrong") is False

    # Non-ASCII candidate must not raise TypeError in compare_digest.
    assert verify_service_token(secret, header_token="tökén-invalid", authorization=None) is False


def test_verify_service_token_fails_closed_when_unset() -> None:
    assert verify_service_token("", header_token="", authorization=None) is False
    assert verify_service_token("", header_token="anything", authorization=None) is False
    assert verify_service_token("   ", header_token="   ", authorization=None) is False
