from __future__ import annotations

import base64
import binascii
import hashlib
import logging
import re
from collections import deque
from pathlib import PurePosixPath
from typing import Annotated, Any, Literal

from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from studyos_ai_worker.chunker import chunk_pages
from studyos_ai_worker.config import (
    DEFAULT_MAX_EMBED_ITEM_CHARS,
    DEFAULT_MIN_CHUNK_TARGET_TOKENS,
    WorkerSettings,
)
from studyos_ai_worker.embedder import Embedder
from studyos_ai_worker.pdf_parser import PdfParseError, parse_pdf_bytes
from studyos_ai_worker.providers import (
    EmbeddingProviderError,
    create_embedder,
    generate_grounded_answer,
)
from studyos_ai_worker.security import require_service_token
from studyos_ai_worker.studio import StudioKind, StudioStatus, generate_studio_artifact
from studyos_ai_worker.verifier import AuthorizedChunk, verify_grounded_answer

logger = logging.getLogger("studyos_ai_worker")

MAX_CONTENT_BASE64_LENGTH = 28 * 1024 * 1024
_PARSE_AND_CHUNK_PATH = "/internal/v1/parse-and-chunk"
_UNSAFE_FILENAME_CHARS_RE = re.compile(
    r"[\x00-\x1f\x7f-\x9f\u00ad\u034f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]"
)


def _error_response(http_status: int, code: str, message: str, headers: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse(
        status_code=http_status,
        content={"error": {"code": code, "message": message}},
        headers=headers,
    )


def _sanitize_filename(raw_name: str) -> str:
    cleaned = _UNSAFE_FILENAME_CHARS_RE.sub("", raw_name).replace("\\", "/")
    candidate = PurePosixPath(cleaned).name.strip()
    candidate = _UNSAFE_FILENAME_CHARS_RE.sub("", candidate)
    if not candidate or candidate in (".", ".."):
        return "document.pdf"
    return candidate[:255]


class _RequestBodyLimitMiddleware:
    """Pure ASGI middleware enforcing per-route request byte limits before buffering."""

    def __init__(
        self,
        app: ASGIApp,
        *,
        max_pdf_bytes: int,
        max_json_bytes: int,
        pdf_path: str = _PARSE_AND_CHUNK_PATH,
    ) -> None:
        self.app = app
        self.max_pdf_bytes = max_pdf_bytes
        self.max_json_bytes = max_json_bytes
        self.pdf_path = pdf_path

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        limit = self.max_pdf_bytes if scope.get("path") == self.pdf_path else self.max_json_bytes
        content_length_headers = [
            val for key, val in scope.get("headers", ()) if key.lower() == b"content-length"
        ]
        if len(content_length_headers) > 1:
            response = _error_response(
                status.HTTP_400_BAD_REQUEST,
                "INVALID_CONTENT_LENGTH",
                "Multiple Content-Length headers are not permitted.",
            )
            await response(scope, receive, send)
            return

        if len(content_length_headers) == 1:
            try:
                raw_len = content_length_headers[0].decode("ascii").strip()
            except UnicodeDecodeError:
                raw_len = ""
            if not raw_len.isdigit():
                response = _error_response(
                    status.HTTP_400_BAD_REQUEST,
                    "INVALID_CONTENT_LENGTH",
                    "Invalid Content-Length header.",
                )
                await response(scope, receive, send)
                return
            if int(raw_len) > limit:
                response = _error_response(
                    status.HTTP_413_CONTENT_TOO_LARGE,
                    "PAYLOAD_TOO_LARGE",
                    "Request body exceeds the maximum allowed size.",
                )
                await response(scope, receive, send)
                return

        buffered: deque[Message] = deque()
        bytes_seen = 0
        while True:
            message = await receive()
            if message["type"] != "http.request":
                buffered.append(message)
                break
            body_chunk = message.get("body", b"")
            bytes_seen += len(body_chunk)
            if bytes_seen > limit:
                buffered.clear()
                response = _error_response(
                    status.HTTP_413_CONTENT_TOO_LARGE,
                    "PAYLOAD_TOO_LARGE",
                    "Request body exceeds the maximum allowed size.",
                )
                await response(scope, receive, send)
                return
            buffered.append(message)
            if not message.get("more_body", False):
                break

        async def _replay_receive() -> Message:
            if buffered:
                return buffered.popleft()
            return await receive()

        await self.app(scope, _replay_receive, send)


class HealthResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    status: Literal["ok"]
    service: str
    embedding_model_id: str = Field(alias="embeddingModelId")
    embedding_dim: int = Field(alias="embeddingDim")


class ParseAndChunkRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    filename: str = Field(min_length=1, max_length=255)
    content_base64: str = Field(
        alias="contentBase64", min_length=1, max_length=MAX_CONTENT_BASE64_LENGTH
    )
    chunk_target_tokens: int | None = Field(
        default=None, alias="chunkTargetTokens", ge=DEFAULT_MIN_CHUNK_TARGET_TOKENS, le=4000
    )
    chunk_overlap_tokens: int | None = Field(default=None, alias="chunkOverlapTokens", ge=0, le=1000)


class PageMetadataResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    page_number: int = Field(alias="pageNumber")
    char_count: int = Field(alias="charCount")


class ChunkResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    chunk_index: int = Field(alias="chunkIndex")
    page_start: int = Field(alias="pageStart")
    page_end: int = Field(alias="pageEnd")
    char_start: int = Field(alias="charStart")
    char_end: int = Field(alias="charEnd")
    heading: str | None = None
    text: str
    token_count: int = Field(alias="tokenCount")
    fingerprint: str


class ParseAndChunkResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    filename: str
    sha256: str
    size_bytes: int = Field(alias="sizeBytes")
    page_count: int = Field(alias="pageCount")
    pages: list[PageMetadataResponse]
    chunks: list[ChunkResponse]


class EmbedRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    texts: list[Annotated[str, Field(max_length=DEFAULT_MAX_EMBED_ITEM_CHARS)]] = Field(
        min_length=1, max_length=128
    )


class EmbedResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    model_id: str = Field(alias="modelId")
    dim: int
    vectors: list[list[float]]


class AuthorizedChunkInput(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    chunk_id: str = Field(alias="chunkId", min_length=1, max_length=128)
    resource_id: str = Field(alias="resourceId", min_length=1, max_length=128)
    version_id: str = Field(alias="versionId", min_length=1, max_length=128)
    page_start: int = Field(alias="pageStart", ge=1)
    page_end: int = Field(alias="pageEnd", ge=1)
    text: str = Field(max_length=50_000)
    heading: str | None = Field(default=None, max_length=256)

    @model_validator(mode="after")
    def _validate_page_range(self) -> AuthorizedChunkInput:
        if self.page_end < self.page_start:
            raise ValueError("pageEnd must be greater than or equal to pageStart.")
        return self


class VerifyAnswerRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    raw_status: str = Field(alias="rawStatus", max_length=32)
    answer_text: str = Field(alias="answerText", max_length=20_000)
    cited_chunk_ids: list[Annotated[str, Field(max_length=128)]] = Field(
        alias="citedChunkIds", max_length=64
    )
    authorized_chunks: list[AuthorizedChunkInput] = Field(alias="authorizedChunks", max_length=64)
    min_support_ratio: float | None = Field(default=None, alias="minSupportRatio", ge=0.0, le=1.0)


class CitationResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    ordinal: int
    resource_id: str = Field(alias="resourceId")
    version_id: str = Field(alias="versionId")
    chunk_id: str = Field(alias="chunkId")
    page_start: int = Field(alias="pageStart")
    page_end: int = Field(alias="pageEnd")
    excerpt: str
    excerpt_hash: str = Field(alias="excerptHash")


class VerifyAnswerResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    status: Literal["grounded", "abstained"]
    answer: str
    citations: list[CitationResponse]
    reason: str
    support_ratio: float = Field(alias="supportRatio")


class GenerateAnswerRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    question: str = Field(min_length=1, max_length=2000)
    authorized_chunks: list[AuthorizedChunkInput] = Field(alias="authorizedChunks", max_length=64)
    min_support_ratio: float | None = Field(default=None, alias="minSupportRatio", ge=0.0, le=1.0)


class GenerateAnswerResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    provider: Literal["local", "openai_compat"]
    model_id: str = Field(alias="modelId")
    status: Literal["grounded", "abstained"]
    answer: str
    citations: list[CitationResponse]
    reason: str
    support_ratio: float = Field(alias="supportRatio")


class GenerateStudioRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    kind: StudioKind
    title: str = Field(min_length=1, max_length=200)
    authorized_chunks: list[AuthorizedChunkInput] = Field(alias="authorizedChunks", max_length=64)


class GenerateStudioResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    provider: Literal["local", "openai_compat"]
    model_id: str = Field(alias="modelId")
    kind: StudioKind
    status: StudioStatus
    content: dict[str, Any]


def create_app(settings: WorkerSettings | None = None) -> FastAPI:
    """Create the isolated internal-only FastAPI AI & ingestion worker app."""
    resolved_settings = settings or WorkerSettings()
    embedder = create_embedder(resolved_settings)

    app = FastAPI(
        title="StudyOS AI Worker",
        version="0.1.0",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.settings = resolved_settings
    app.state.embedder = embedder
    app.add_middleware(
        _RequestBodyLimitMiddleware,
        max_pdf_bytes=resolved_settings.MAX_REQUEST_BYTES_PDF,
        max_json_bytes=resolved_settings.MAX_REQUEST_BYTES_JSON,
    )

    @app.exception_handler(HTTPException)
    async def _http_exc_handler(_request: Request, exc: HTTPException) -> JSONResponse:
        if isinstance(exc.detail, dict) and "error" in exc.detail:
            return JSONResponse(status_code=exc.status_code, content=exc.detail, headers=exc.headers)
        return _error_response(exc.status_code, "HTTP_ERROR", str(exc.detail), headers=exc.headers)

    @app.exception_handler(RequestValidationError)
    async def _validation_exc_handler(_request: Request, _exc: RequestValidationError) -> JSONResponse:
        # Avoid echoing raw input bodies (which may contain document text) in 422 responses.
        return _error_response(
            422,
            "VALIDATION_ERROR",
            "Request payload failed schema validation.",
        )

    @app.exception_handler(Exception)
    async def _unhandled_exc_handler(_request: Request, exc: Exception) -> JSONResponse:
        logger.error("unhandled_error type=%s", type(exc).__name__)
        return _error_response(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Worker encountered an internal error.",
        )

    @app.get("/healthz", response_model=HealthResponse, response_model_by_alias=True)
    async def healthz() -> HealthResponse:
        cfg: WorkerSettings = app.state.settings
        return HealthResponse(
            status="ok",
            service="studyos-ai-worker",
            embeddingModelId=cfg.EMBEDDING_MODEL_ID,
            embeddingDim=cfg.EMBEDDING_DIM,
        )

    @app.post(
        "/internal/v1/parse-and-chunk",
        response_model=ParseAndChunkResponse,
        response_model_by_alias=True,
        dependencies=[Depends(require_service_token)],
    )
    def parse_and_chunk(payload: ParseAndChunkRequest) -> ParseAndChunkResponse | JSONResponse:
        cfg: WorkerSettings = app.state.settings

        max_b64_len = ((cfg.MAX_PDF_BYTES + 2) // 3) * 4 + 4096
        if len(payload.content_base64) > max_b64_len:
            return _error_response(
                status.HTTP_413_CONTENT_TOO_LARGE,
                "FILE_TOO_LARGE",
                f"Encoded PDF payload exceeds the maximum allowed size of {cfg.MAX_PDF_BYTES} bytes.",
            )

        compact_b64 = "".join(payload.content_base64.split())
        try:
            raw_bytes = base64.b64decode(compact_b64, validate=True)
        except (binascii.Error, ValueError):
            return _error_response(
                status.HTTP_400_BAD_REQUEST,
                "INVALID_BASE64",
                "contentBase64 is not valid base64 data.",
            )

        target_tokens = (
            payload.chunk_target_tokens
            if payload.chunk_target_tokens is not None
            else cfg.CHUNK_TARGET_TOKENS
        )
        overlap_tokens = (
            payload.chunk_overlap_tokens
            if payload.chunk_overlap_tokens is not None
            else cfg.CHUNK_OVERLAP_TOKENS
        )
        if target_tokens < cfg.MIN_CHUNK_TARGET_TOKENS:
            return _error_response(
                422,
                "INVALID_CHUNKING_PARAMS",
                f"chunkTargetTokens must be at least {cfg.MIN_CHUNK_TARGET_TOKENS}.",
            )
        if overlap_tokens >= target_tokens:
            return _error_response(
                422,
                "INVALID_CHUNKING_PARAMS",
                "chunkOverlapTokens must be smaller than chunkTargetTokens.",
            )
        min_step = max(16, target_tokens // 4)
        if (target_tokens - overlap_tokens) < min_step:
            return _error_response(
                422,
                "INVALID_CHUNKING_PARAMS",
                f"Chunk step (chunkTargetTokens - chunkOverlapTokens) must be at least {min_step}.",
            )

        try:
            parsed = parse_pdf_bytes(
                raw_bytes,
                max_bytes=cfg.MAX_PDF_BYTES,
                max_pages=cfg.MAX_PDF_PAGES,
            )
        except PdfParseError as exc:
            logger.info("pdf_parse_rejected code=%s size_bytes=%d", exc.code, len(raw_bytes))
            http_status = (
                status.HTTP_413_CONTENT_TOO_LARGE
                if exc.code == "FILE_TOO_LARGE"
                else 422
            )
            return _error_response(http_status, exc.code, exc.message)

        try:
            chunks = chunk_pages(
                parsed.pages,
                target_tokens=target_tokens,
                overlap_tokens=overlap_tokens,
                max_chunks=cfg.MAX_CHUNKS_PER_DOCUMENT,
            )
        except ValueError as exc:
            return _error_response(422, "INVALID_CHUNKING_PARAMS", str(exc))
        sha256_hex = hashlib.sha256(raw_bytes).hexdigest()
        safe_name = _sanitize_filename(payload.filename)

        logger.info(
            "pdf_parsed_and_chunked size_bytes=%d page_count=%d chunk_count=%d",
            len(raw_bytes),
            parsed.page_count,
            len(chunks),
        )

        return ParseAndChunkResponse(
            filename=safe_name,
            sha256=sha256_hex,
            sizeBytes=len(raw_bytes),
            pageCount=parsed.page_count,
            pages=[
                PageMetadataResponse(pageNumber=p.page_number, charCount=len(p.text))
                for p in parsed.pages
            ],
            chunks=[
                ChunkResponse(
                    chunkIndex=c.chunk_index,
                    pageStart=c.page_start,
                    pageEnd=c.page_end,
                    charStart=c.char_start,
                    charEnd=c.char_end,
                    heading=c.heading,
                    text=c.text,
                    tokenCount=c.token_count,
                    fingerprint=c.fingerprint,
                )
                for c in chunks
            ],
        )

    @app.post(
        "/internal/v1/embed",
        response_model=EmbedResponse,
        response_model_by_alias=True,
        dependencies=[Depends(require_service_token)],
    )
    def embed(payload: EmbedRequest) -> EmbedResponse | JSONResponse:
        cfg: WorkerSettings = app.state.settings
        if len(payload.texts) > cfg.MAX_EMBED_BATCH_SIZE:
            return _error_response(
                422,
                "BATCH_TOO_LARGE",
                f"Batch size exceeds limit of {cfg.MAX_EMBED_BATCH_SIZE}.",
            )
        if any(len(text) > cfg.MAX_EMBED_ITEM_CHARS for text in payload.texts):
            return _error_response(
                422,
                "TEXT_TOO_LONG",
                f"Each text item must be at most {cfg.MAX_EMBED_ITEM_CHARS} characters.",
            )

        active_embedder: Embedder = app.state.embedder
        try:
            vectors = active_embedder.embed_texts(payload.texts)
        except EmbeddingProviderError as exc:
            return _error_response(status.HTTP_502_BAD_GATEWAY, exc.code, exc.message)
        logger.info(
            "embed_batch_completed model_id=%s dim=%d count=%d",
            active_embedder.model_id,
            active_embedder.dim,
            len(vectors),
        )
        return EmbedResponse(
            modelId=active_embedder.model_id,
            dim=active_embedder.dim,
            vectors=vectors,
        )

    @app.post(
        "/internal/v1/verify-answer",
        response_model=VerifyAnswerResponse,
        response_model_by_alias=True,
        dependencies=[Depends(require_service_token)],
    )
    def verify_answer(payload: VerifyAnswerRequest) -> VerifyAnswerResponse | JSONResponse:
        cfg: WorkerSettings = app.state.settings
        authorized_by_id: dict[str, AuthorizedChunk] = {}
        for item in payload.authorized_chunks:
            if item.chunk_id in authorized_by_id:
                return _error_response(
                    422,
                    "DUPLICATE_CHUNK_ID",
                    "authorizedChunks must contain unique chunkId values.",
                )
            authorized_by_id[item.chunk_id] = AuthorizedChunk(
                chunk_id=item.chunk_id,
                resource_id=item.resource_id,
                version_id=item.version_id,
                page_start=item.page_start,
                page_end=item.page_end,
                text=item.text,
                heading=item.heading,
            )

        effective_min_support = (
            max(cfg.MIN_EVIDENCE_SUPPORT_RATIO, payload.min_support_ratio)
            if payload.min_support_ratio is not None
            else cfg.MIN_EVIDENCE_SUPPORT_RATIO
        )
        result = verify_grounded_answer(
            raw_status=payload.raw_status,
            answer_text=payload.answer_text,
            cited_chunk_ids=payload.cited_chunk_ids,
            authorized_chunks_by_id=authorized_by_id,
            min_support_ratio=effective_min_support,
            max_excerpt_chars=cfg.MAX_CITATION_EXCERPT_CHARS,
        )
        logger.info(
            "answer_verified status=%s reason=%s citation_count=%d",
            result.status,
            result.reason,
            len(result.citations),
        )
        return VerifyAnswerResponse(
            status=result.status,
            answer=result.answer,
            citations=[
                CitationResponse(
                    ordinal=c.ordinal,
                    resourceId=c.resource_id,
                    versionId=c.version_id,
                    chunkId=c.chunk_id,
                    pageStart=c.page_start,
                    pageEnd=c.page_end,
                    excerpt=c.excerpt,
                    excerptHash=c.excerpt_hash,
                )
                for c in result.citations
            ],
            reason=result.reason,
            supportRatio=result.support_ratio,
        )

    @app.post(
        "/internal/v1/generate-studio",
        response_model=GenerateStudioResponse,
        response_model_by_alias=True,
        dependencies=[Depends(require_service_token)],
    )
    def generate_studio(payload: GenerateStudioRequest) -> GenerateStudioResponse | JSONResponse:
        cfg: WorkerSettings = app.state.settings
        seen_ids: set[str] = set()
        authorized_chunks: list[AuthorizedChunk] = []
        for item in payload.authorized_chunks:
            if item.chunk_id in seen_ids:
                return _error_response(
                    422,
                    "DUPLICATE_CHUNK_ID",
                    "authorizedChunks must contain unique chunkId values.",
                )
            seen_ids.add(item.chunk_id)
            authorized_chunks.append(
                AuthorizedChunk(
                    chunk_id=item.chunk_id,
                    resource_id=item.resource_id,
                    version_id=item.version_id,
                    page_start=item.page_start,
                    page_end=item.page_end,
                    text=item.text,
                    heading=item.heading,
                )
            )

        generated = generate_studio_artifact(
            payload.kind,
            payload.title,
            authorized_chunks,
            cfg,
        )
        logger.info(
            "studio_generated provider=%s kind=%s status=%s",
            generated.provider,
            generated.kind,
            generated.status,
        )
        return GenerateStudioResponse(
            provider=generated.provider,
            modelId=generated.model_id,
            kind=generated.kind,
            status=generated.status,
            content=generated.content,
        )

    @app.post(
        "/internal/v1/generate-answer",
        response_model=GenerateAnswerResponse,
        response_model_by_alias=True,
        dependencies=[Depends(require_service_token)],
    )
    def generate_answer(payload: GenerateAnswerRequest) -> GenerateAnswerResponse | JSONResponse:
        cfg: WorkerSettings = app.state.settings
        seen_ids: set[str] = set()
        authorized_chunks: list[AuthorizedChunk] = []
        for item in payload.authorized_chunks:
            if item.chunk_id in seen_ids:
                return _error_response(
                    422,
                    "DUPLICATE_CHUNK_ID",
                    "authorizedChunks must contain unique chunkId values.",
                )
            seen_ids.add(item.chunk_id)
            authorized_chunks.append(
                AuthorizedChunk(
                    chunk_id=item.chunk_id,
                    resource_id=item.resource_id,
                    version_id=item.version_id,
                    page_start=item.page_start,
                    page_end=item.page_end,
                    text=item.text,
                    heading=item.heading,
                )
            )

        generated = generate_grounded_answer(
            payload.question,
            authorized_chunks,
            cfg,
            min_support_ratio=payload.min_support_ratio,
        )
        result = generated.verified
        logger.info(
            "answer_generated provider=%s status=%s reason=%s citation_count=%d",
            generated.provider,
            result.status,
            result.reason,
            len(result.citations),
        )
        return GenerateAnswerResponse(
            provider=generated.provider,
            modelId=generated.model_id,
            status=result.status,
            answer=result.answer,
            citations=[
                CitationResponse(
                    ordinal=c.ordinal,
                    resourceId=c.resource_id,
                    versionId=c.version_id,
                    chunkId=c.chunk_id,
                    pageStart=c.page_start,
                    pageEnd=c.page_end,
                    excerpt=c.excerpt,
                    excerptHash=c.excerpt_hash,
                )
                for c in result.citations
            ],
            reason=result.reason,
            supportRatio=result.support_ratio,
        )

    @app.post(
        "/internal/v1/generate-studio",
        response_model=GenerateStudioResponse,
        response_model_by_alias=True,
        dependencies=[Depends(require_service_token)],
    )
    def generate_studio(payload: GenerateStudioRequest) -> GenerateStudioResponse | JSONResponse:
        cfg: WorkerSettings = app.state.settings
        seen_ids: set[str] = set()
        authorized_chunks: list[AuthorizedChunk] = []
        for item in payload.authorized_chunks:
            if item.chunk_id in seen_ids:
                return _error_response(
                    422,
                    "DUPLICATE_CHUNK_ID",
                    "authorizedChunks must contain unique chunkId values.",
                )
            seen_ids.add(item.chunk_id)
            authorized_chunks.append(
                AuthorizedChunk(
                    chunk_id=item.chunk_id,
                    resource_id=item.resource_id,
                    version_id=item.version_id,
                    page_start=item.page_start,
                    page_end=item.page_end,
                    text=item.text,
                    heading=item.heading,
                )
            )

        generated = generate_studio_artifact(
            payload.kind,
            payload.title,
            authorized_chunks,
            cfg,
        )
        logger.info(
            "studio_generated provider=%s kind=%s status=%s",
            generated.provider,
            generated.kind,
            generated.status,
        )
        return GenerateStudioResponse(
            provider=generated.provider,
            modelId=generated.model_id,
            kind=generated.kind,
            status=generated.status,
            content=generated.content,
        )

    return app
