from __future__ import annotations

from typing import Literal
from urllib.parse import urlsplit, urlunsplit

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

AppEnv = Literal["development", "test", "staging", "production"]
LlmProvider = Literal["local", "openai_compat"]
EmbeddingProvider = Literal["local", "openai_compat"]
MIN_PROD_TOKEN_LENGTH = 24
DEFAULT_MIN_CHUNK_TARGET_TOKENS = 32
DEFAULT_MAX_EMBED_ITEM_CHARS = 16_000
DEFAULT_OPENAI_COMPAT_MODEL = "gpt-4o-mini"


def validate_openai_compat_base_url(raw_url: str, app_env: AppEnv) -> str:
    """Validate and normalize an OpenAI-compatible base URL.

    Rejects non-http(s) schemes, embedded credentials/userinfo, query strings,
    fragments, and plaintext http:// in staging/production.
    """
    cleaned = raw_url.strip()
    if not cleaned:
        raise ValueError("OPENAI_COMPAT_BASE_URL must not be blank.")
    parsed = urlsplit(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.netloc or not parsed.hostname:
        raise ValueError("OPENAI_COMPAT_BASE_URL must be a valid http(s) URL.")
    if parsed.username is not None or parsed.password is not None:
        raise ValueError("OPENAI_COMPAT_BASE_URL must not include credentials or userinfo.")
    if parsed.query or parsed.fragment:
        raise ValueError("OPENAI_COMPAT_BASE_URL must not include query parameters or fragments.")
    if app_env in ("staging", "production") and parsed.scheme != "https":
        raise ValueError(
            f"OPENAI_COMPAT_BASE_URL must use https:// when APP_ENV={app_env}."
        )
    normalized_path = parsed.path.rstrip("/")
    return urlunsplit((parsed.scheme, parsed.netloc, normalized_path, "", ""))


class WorkerSettings(BaseSettings):
    """Runtime configuration for the isolated StudyOS AI & ingestion worker."""

    model_config = SettingsConfigDict(
        env_prefix="",
        case_sensitive=True,
        extra="ignore",
    )

    APP_ENV: AppEnv = "production"
    INTERNAL_SERVICE_TOKEN: str = Field(default="", repr=False)

    LLM_PROVIDER: LlmProvider = "local"
    LLM_MODEL: str = ""
    EMBEDDING_PROVIDER: EmbeddingProvider = "local"
    OPENAI_COMPAT_BASE_URL: str = ""
    OPENAI_COMPAT_API_KEY: str = Field(default="", repr=False)
    OPENAI_COMPAT_TIMEOUT_SECONDS: float = Field(default=15.0, ge=1.0, le=60.0)

    EMBEDDING_MODEL_ID: str = Field(default="det-hash-384-v1", min_length=1)
    EMBEDDING_DIM: int = Field(default=384, ge=8, le=4096)

    MAX_PDF_BYTES: int = Field(default=20 * 1024 * 1024, ge=1, le=100 * 1024 * 1024)
    MAX_PDF_PAGES: int = Field(default=200, ge=1, le=2000)

    MAX_REQUEST_BYTES_PDF: int = Field(
        default=28 * 1024 * 1024, ge=1024, le=150 * 1024 * 1024
    )
    MAX_REQUEST_BYTES_JSON: int = Field(
        default=1 * 1024 * 1024, ge=1024, le=20 * 1024 * 1024
    )

    CHUNK_TARGET_TOKENS: int = Field(default=500, ge=1, le=4000)
    CHUNK_OVERLAP_TOKENS: int = Field(default=80, ge=0, le=1000)
    MIN_CHUNK_TARGET_TOKENS: int = Field(
        default=DEFAULT_MIN_CHUNK_TARGET_TOKENS, ge=DEFAULT_MIN_CHUNK_TARGET_TOKENS, le=4000
    )
    MAX_CHUNKS_PER_DOCUMENT: int = Field(default=1000, ge=1, le=50_000)

    MAX_CONTEXT_TOKENS: int = Field(default=6000, ge=1, le=200_000)
    MAX_OUTPUT_TOKENS: int = Field(default=1000, ge=1, le=32_000)

    MAX_EMBED_BATCH_SIZE: int = Field(default=128, ge=1, le=512)
    MAX_EMBED_ITEM_CHARS: int = Field(default=DEFAULT_MAX_EMBED_ITEM_CHARS, ge=1, le=100_000)
    MIN_EVIDENCE_SUPPORT_RATIO: float = Field(default=0.35, ge=0.0, le=1.0)
    MAX_CITATION_EXCERPT_CHARS: int = Field(default=400, ge=40, le=2000)

    @field_validator(
        "INTERNAL_SERVICE_TOKEN",
        "OPENAI_COMPAT_BASE_URL",
        "OPENAI_COMPAT_API_KEY",
        "LLM_MODEL",
        mode="before",
    )
    @classmethod
    def _strip_secret_and_url_strings(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @model_validator(mode="after")
    def _validate_invariants(self) -> WorkerSettings:
        if not self.EMBEDDING_MODEL_ID.strip():
            raise ValueError("EMBEDDING_MODEL_ID must not be blank.")

        if self.CHUNK_TARGET_TOKENS < self.MIN_CHUNK_TARGET_TOKENS:
            raise ValueError(
                f"CHUNK_TARGET_TOKENS must be at least {self.MIN_CHUNK_TARGET_TOKENS}."
            )

        if self.CHUNK_OVERLAP_TOKENS >= self.CHUNK_TARGET_TOKENS:
            raise ValueError("CHUNK_OVERLAP_TOKENS must be smaller than CHUNK_TARGET_TOKENS.")

        min_step = max(16, self.CHUNK_TARGET_TOKENS // 4)
        if (self.CHUNK_TARGET_TOKENS - self.CHUNK_OVERLAP_TOKENS) < min_step:
            raise ValueError(
                f"Chunk step (CHUNK_TARGET_TOKENS - CHUNK_OVERLAP_TOKENS) must be at least {min_step}."
            )

        if self.OPENAI_COMPAT_BASE_URL:
            self.OPENAI_COMPAT_BASE_URL = validate_openai_compat_base_url(
                self.OPENAI_COMPAT_BASE_URL, self.APP_ENV
            )

        uses_openai_compat = (
            self.LLM_PROVIDER == "openai_compat"
            or self.EMBEDDING_PROVIDER == "openai_compat"
        )
        if uses_openai_compat and not self.OPENAI_COMPAT_BASE_URL:
            raise ValueError(
                "OPENAI_COMPAT_BASE_URL is required when LLM_PROVIDER or EMBEDDING_PROVIDER is openai_compat."
            )

        if self.APP_ENV in ("staging", "production"):
            if len(self.INTERNAL_SERVICE_TOKEN) < MIN_PROD_TOKEN_LENGTH:
                raise ValueError(
                    f"INTERNAL_SERVICE_TOKEN must be at least {MIN_PROD_TOKEN_LENGTH} "
                    f"characters when APP_ENV={self.APP_ENV}."
                )
            if uses_openai_compat and not self.OPENAI_COMPAT_API_KEY:
                raise ValueError(
                    f"OPENAI_COMPAT_API_KEY is required for openai_compat when APP_ENV={self.APP_ENV}."
                )

        return self
