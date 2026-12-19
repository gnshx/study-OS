from __future__ import annotations

import base64
import inspect

from fastapi.testclient import TestClient
from pypdf.errors import DependencyError, LimitReachedError

from studyos_ai_worker.app import create_app
from studyos_ai_worker.config import WorkerSettings
from test_pdf_parser import make_pdf_bytes

TEST_TOKEN = "test-internal-service-token-1234567890"


def _make_client(token: str = TEST_TOKEN) -> TestClient:
    settings = WorkerSettings(APP_ENV="test", INTERNAL_SERVICE_TOKEN=token)
    return TestClient(create_app(settings))


def test_healthz_is_public_and_exposes_no_secrets() -> None:
    client = _make_client()
    response = client.get("/healthz")

    assert response.status_code == 200
    body = response.json()
    assert body == {
        "status": "ok",
        "service": "studyos-ai-worker",
        "embeddingModelId": "det-hash-384-v1",
        "embeddingDim": 384,
    }
    assert TEST_TOKEN not in response.text


def test_protected_routes_return_401_without_or_with_bad_token() -> None:
    client = _make_client()
    endpoints = [
        ("/internal/v1/parse-and-chunk", {"filename": "a.pdf", "contentBase64": "JVBERi0x"}),
        ("/internal/v1/embed", {"texts": ["hello"]}),
        (
            "/internal/v1/verify-answer",
            {"rawStatus": "grounded", "answerText": "x", "citedChunkIds": [], "authorizedChunks": []},
        ),
    ]

    for path, payload in endpoints:
        r_missing = client.post(path, json=payload)
        assert r_missing.status_code == 401

        r_bad = client.post(path, json=payload, headers={"X-Internal-Service-Token": "bad-token"})
        assert r_bad.status_code == 401


def test_parse_and_chunk_round_trip_and_invalid_magic() -> None:
    client = _make_client()
    pdf_bytes = make_pdf_bytes(["Chapter 1 Overview", "StudyOS verifies every citation against authorized chunks."])
    headers = {"X-Internal-Service-Token": TEST_TOKEN}

    ok = client.post(
        "/internal/v1/parse-and-chunk",
        headers=headers,
        json={
            "filename": "../nested/lecture.pdf",
            "contentBase64": base64.b64encode(pdf_bytes).decode("ascii"),
        },
    )
    assert ok.status_code == 200
    body = ok.json()
    assert body["filename"] == "lecture.pdf"
    assert body["pageCount"] == 2
    assert len(body["pages"]) == 2
    assert len(body["chunks"]) >= 1
    assert len(body["sha256"]) == 64

    bad = client.post(
        "/internal/v1/parse-and-chunk",
        headers=headers,
        json={
            "filename": "fake.pdf",
            "contentBase64": base64.b64encode(b"not a pdf").decode("ascii"),
        },
    )
    assert bad.status_code == 422
    assert bad.json()["error"]["code"] == "INVALID_MAGIC"


def test_embed_round_trip_via_bearer_and_batch_bound() -> None:
    client = _make_client()
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}

    ok = client.post("/internal/v1/embed", headers=headers, json={"texts": ["linear algebra", "matrix rank"]})
    assert ok.status_code == 200
    body = ok.json()
    assert body["modelId"] == "det-hash-384-v1"
    assert body["dim"] == 384
    assert len(body["vectors"]) == 2
    assert len(body["vectors"][0]) == 384

    too_many = client.post("/internal/v1/embed", headers=headers, json={"texts": ["x"] * 129})
    assert too_many.status_code == 422


def test_verify_answer_round_trip() -> None:
    client = _make_client()
    headers = {"X-Internal-Service-Token": TEST_TOKEN}

    grounded = client.post(
        "/internal/v1/verify-answer",
        headers=headers,
        json={
            "rawStatus": "grounded",
            "answerText": "Every citation is reconstructed from trusted database records [1].",
            "citedChunkIds": ["c-1"],
            "authorizedChunks": [
                {
                    "chunkId": "c-1",
                    "resourceId": "r-1",
                    "versionId": "v-1",
                    "pageStart": 2,
                    "pageEnd": 2,
                    "text": "Every citation is reconstructed strictly from trusted database records.",
                }
            ],
        },
    )
    assert grounded.status_code == 200
    g_body = grounded.json()
    assert g_body["status"] == "grounded"
    assert g_body["citations"][0]["chunkId"] == "c-1"

    abstained = client.post(
        "/internal/v1/verify-answer",
        headers=headers,
        json={
            "rawStatus": "grounded",
            "answerText": "Fabricated answer [1].",
            "citedChunkIds": ["c-fabricated"],
            "authorizedChunks": [
                {
                    "chunkId": "c-1",
                    "resourceId": "r-1",
                    "versionId": "v-1",
                    "pageStart": 2,
                    "pageEnd": 2,
                    "text": "Every citation is reconstructed strictly from trusted database records.",
                }
            ],
        },
    )
    assert abstained.status_code == 200
    a_body = abstained.json()
    assert a_body["status"] == "abstained"
    assert a_body["citations"] == []


def test_healthz_route_is_async() -> None:
    app = create_app(WorkerSettings(APP_ENV="test", INTERNAL_SERVICE_TOKEN=TEST_TOKEN))
    health_route = next(route for route in app.routes if route.path == "/healthz")
    assert inspect.iscoroutinefunction(health_route.endpoint)


def test_request_body_size_limits_return_413_and_reject_bad_content_length() -> None:
    client = _make_client()
    headers = {"X-Internal-Service-Token": TEST_TOKEN, "Content-Type": "application/json"}

    # Oversized JSON body with Content-Length.
    big_json = b'{"texts":["' + (b"a" * (1024 * 1024 + 64)) + b'"]}'
    r_json = client.post("/internal/v1/embed", headers=headers, content=big_json)
    assert r_json.status_code == 413
    assert r_json.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"

    # Oversized chunked streaming JSON body (no Content-Length header).
    def _stream_chunks():
        chunk = b"a" * (256 * 1024)
        for _ in range(5):
            yield chunk

    r_chunked = client.post("/internal/v1/embed", headers=headers, content=_stream_chunks())
    assert r_chunked.status_code == 413
    assert r_chunked.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"

    # Oversized PDF route limit enforced by middleware.
    tight_pdf_client = TestClient(
        create_app(
            WorkerSettings(
                APP_ENV="test",
                INTERNAL_SERVICE_TOKEN=TEST_TOKEN,
                MAX_REQUEST_BYTES_PDF=2048,
            )
        )
    )
    r_pdf = tight_pdf_client.post(
        "/internal/v1/parse-and-chunk",
        headers=headers,
        content=b'{"filename":"a.pdf","contentBase64":"' + (b"A" * 2048) + b'"}',
    )
    assert r_pdf.status_code == 413
    assert r_pdf.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"

    # Negative / malformed Content-Length header rejected with 400.
    r_bad_len = client.post(
        "/internal/v1/embed",
        headers={**headers, "Content-Length": "not-a-number"},
        content=b"{}",
    )
    assert r_bad_len.status_code == 400
    assert r_bad_len.json()["error"]["code"] == "INVALID_CONTENT_LENGTH"


def test_huge_embed_item_and_bad_chunking_and_page_range_return_422() -> None:
    client = _make_client()
    headers = {"X-Internal-Service-Token": TEST_TOKEN}

    huge_item = client.post("/internal/v1/embed", headers=headers, json={"texts": ["a" * 16_001]})
    assert huge_item.status_code == 422

    pdf_b64 = base64.b64encode(make_pdf_bytes(["hello world test text"])).decode("ascii")
    tiny_target = client.post(
        "/internal/v1/parse-and-chunk",
        headers=headers,
        json={"filename": "a.pdf", "contentBase64": pdf_b64, "chunkTargetTokens": 2},
    )
    assert tiny_target.status_code == 422

    tiny_step = client.post(
        "/internal/v1/parse-and-chunk",
        headers=headers,
        json={
            "filename": "a.pdf",
            "contentBase64": pdf_b64,
            "chunkTargetTokens": 40,
            "chunkOverlapTokens": 30,
        },
    )
    assert tiny_step.status_code == 422
    assert tiny_step.json()["error"]["code"] == "INVALID_CHUNKING_PARAMS"

    bad_page_range = client.post(
        "/internal/v1/verify-answer",
        headers=headers,
        json={
            "rawStatus": "grounded",
            "answerText": "trusted database records [1].",
            "citedChunkIds": ["c-1"],
            "authorizedChunks": [
                {
                    "chunkId": "c-1",
                    "resourceId": "r-1",
                    "versionId": "v-1",
                    "pageStart": 5,
                    "pageEnd": 2,
                    "text": "trusted database records.",
                }
            ],
        },
    )
    assert bad_page_range.status_code == 422

    long_cited_id = client.post(
        "/internal/v1/verify-answer",
        headers=headers,
        json={
            "rawStatus": "grounded",
            "answerText": "trusted database records [1].",
            "citedChunkIds": ["c" * 129],
            "authorizedChunks": [],
        },
    )
    assert long_cited_id.status_code == 422


def test_min_support_ratio_zero_is_floored_to_server_minimum() -> None:
    client = _make_client()
    headers = {"X-Internal-Service-Token": TEST_TOKEN}

    resp = client.post(
        "/internal/v1/verify-answer",
        headers=headers,
        json={
            "rawStatus": "grounded",
            "answerText": "Photosynthesis converts carbon dioxide into glucose using sunlight [1].",
            "citedChunkIds": ["c-1"],
            "minSupportRatio": 0.0,
            "authorizedChunks": [
                {
                    "chunkId": "c-1",
                    "resourceId": "r-1",
                    "versionId": "v-1",
                    "pageStart": 1,
                    "pageEnd": 1,
                    "text": "Loop invariants remain satisfied across consensus rounds.",
                }
            ],
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "abstained"
    assert body["reason"] == "INSUFFICIENT_EVIDENCE"
    assert body["citations"] == []


def test_filename_strips_bidi_zero_width_and_control_chars() -> None:
    client = _make_client()
    headers = {"X-Internal-Service-Token": TEST_TOKEN}
    pdf_b64 = base64.b64encode(make_pdf_bytes(["Lecture notes on linear algebra."])).decode("ascii")

    resp = client.post(
        "/internal/v1/parse-and-chunk",
        headers=headers,
        json={
            "filename": "\r\n\u202e../secret/\x00\x1f\x7fevil\u200b\ufefffile.pdf",
            "contentBase64": pdf_b64,
        },
    )
    assert resp.status_code == 200
    assert resp.json()["filename"] == "evilfile.pdf"


def test_pypdf_limit_and_dependency_errors_never_500(monkeypatch) -> None:
    client = _make_client()
    headers = {"X-Internal-Service-Token": TEST_TOKEN}
    pdf_b64 = base64.b64encode(b"%PDF-1.7\nfake").decode("ascii")

    from studyos_ai_worker import pdf_parser

    class _LimitPage:
        def extract_text(self) -> str:
            raise LimitReachedError("bomb")

    class _DepPage:
        def extract_text(self) -> str:
            raise DependencyError("missing")

    class _LimitReader:
        is_encrypted = False
        pages = [_LimitPage()]

        def __init__(self, *_args, **_kwargs) -> None:
            pass

    class _DepReader:
        is_encrypted = False
        pages = [_DepPage()]

        def __init__(self, *_args, **_kwargs) -> None:
            pass

    monkeypatch.setattr(pdf_parser, "PdfReader", _LimitReader)
    r_limit = client.post(
        "/internal/v1/parse-and-chunk",
        headers=headers,
        json={"filename": "bomb.pdf", "contentBase64": pdf_b64},
    )
    assert r_limit.status_code == 413
    assert r_limit.json()["error"]["code"] == "FILE_TOO_LARGE"

    monkeypatch.setattr(pdf_parser, "PdfReader", _DepReader)
    r_dep = client.post(
        "/internal/v1/parse-and-chunk",
        headers=headers,
        json={"filename": "codec.pdf", "contentBase64": pdf_b64},
    )
    assert r_dep.status_code == 422
    assert r_dep.json()["error"]["code"] == "CORRUPT_PDF"
