from __future__ import annotations

import base64
import binascii
import hashlib
import logging
from pathlib import PurePosixPath
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from studyos_ai_worker.chunker import chunk_pages
from studyos_ai_worker.config import WorkerSettings
from studyos_ai_worker.embedder import DeterministicHashEmbedder
from studyos_ai_worker.pdf_parser import PdfParseError, parse_pdf_bytes
from studyos_ai_worker.security import require_service_token
from studyos_ai_worker.verifier import AuthorizedChunk, verify_grounded_answer

logger = logging.getLogger("studyos_ai_worker")


def _error_response(http_status: int, code: str, message: str, headers: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse(
        status_code=http_status,
        content={"error": {"code": code, "message": message}},
        headers=headers,
    )


def _sanitize_filename(raw_name: str) -> str:
    candidate = PurePosixPath(raw_name.replace("\\", "/")).name.strip()
    if not candidate or candidate in (".", ".."):
        return "document.pdf"
    return candidate[:255]


class HealthResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    status: Literal["ok"]
    service: str
    embedding_model_id: str = Field(alias="embeddingModelId")
    embedding_dim: int = Field(alias="embeddingDim")


class ParseAndChunkRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    filename: str = Field(min_length=1, max_length=255)
    content_base64: str = Field(alias="contentBase64", min_length=1)
    chunk_target_tokens: int | None = Field(default=None, alias="chunkTargetTokens", ge=1, le=4000)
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

    texts: list[str] = Field(min_length=1, max_length=128)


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


class VerifyAnswerRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    raw_status: str = Field(alias="rawStatus", max_length=32)
    answer_text: str = Field(alias="answerText", max_length=20_000)
    cited_chunk_ids: list[str] = Field(alias="citedChunkIds", max_length=64)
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


def create_app(settings: WorkerSettings | None = None) -> FastAPI:
    """Create the isolated internal-only FastAPI AI & ingestion worker app."""
    resolved_settings = settings or WorkerSettings()
    embedder = DeterministicHashEmbedder(
        dim=resolved_settings.EMBEDDING_DIM,
        model_id=resolved_settings.EMBEDDING_MODEL_ID,
    )

    app = FastAPI(
        title="StudyOS AI Worker",
        version="0.1.0",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.settings = resolved_settings
    app.state.embedder = embedder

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
    def healthz() -> HealthResponse:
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
                status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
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

        target_tokens = payload.chunk_target_tokens or cfg.CHUNK_TARGET_TOKENS
        overlap_tokens = (
            payload.chunk_overlap_tokens
            if payload.chunk_overlap_tokens is not None
            else cfg.CHUNK_OVERLAP_TOKENS
        )
        if overlap_tokens >= target_tokens:
            return _error_response(
                422,
                "INVALID_CHUNKING_PARAMS",
                "chunkOverlapTokens must be smaller than chunkTargetTokens.",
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
                status.HTTP_413_REQUEST_ENTITY_TOO_LARGE
                if exc.code == "FILE_TOO_LARGE"
                else 422
            )
            return _error_response(http_status, exc.code, exc.message)

        chunks = chunk_pages(
            parsed.pages,
            target_tokens=target_tokens,
            overlap_tokens=overlap_tokens,
        )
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

        active_embedder: DeterministicHashEmbedder = app.state.embedder
        vectors = active_embedder.embed_texts(payload.texts)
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

        result = verify_grounded_answer(
            raw_status=payload.raw_status,
            answer_text=payload.answer_text,
            cited_chunk_ids=payload.cited_chunk_ids,
            authorized_chunks_by_id=authorized_by_id,
            min_support_ratio=(
                payload.min_support_ratio
                if payload.min_support_ratio is not None
                else cfg.MIN_EVIDENCE_SUPPORT_RATIO
            ),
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

    return app
