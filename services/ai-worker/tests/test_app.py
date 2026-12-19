from __future__ import annotations

import base64

from fastapi.testclient import TestClient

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
