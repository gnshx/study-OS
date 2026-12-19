# StudyOS AI & Ingestion Worker

Isolated internal Python service (`services/ai-worker`) handling bounded PDF parsing, deterministic chunking, local deterministic embeddings, and post-generation citation verification per `ADR-001`, `ADR-006`, `ADR-012`, and `docs/04-LLD.md §8`.

No external LLM API calls, public routes, database connections, or heavy ML dependencies are included in this baseline.

## Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/healthz` | None (internal probe) | Returns `{status, service, embeddingModelId, embeddingDim}` with no secrets. |
| `POST` | `/internal/v1/parse-and-chunk` | Service token | Accepts JSON `{filename, contentBase64, chunkTargetTokens?, chunkOverlapTokens?}`; validates magic header, size, page cap, and encryption; returns page metadata + deterministic chunks. |
| `POST` | `/internal/v1/embed` | Service token | Accepts `{texts}` (max 128 items); returns `{modelId, dim, vectors}` using `DeterministicHashEmbedder` (`det-hash-384-v1`, L2-normalized BLAKE2b signed projection). |
| `POST` | `/internal/v1/verify-answer` | Service token | Validates `rawStatus`, `answerText`, and `citedChunkIds` strictly against caller-supplied `authorizedChunks`; rejects fabricated/unauthorized IDs, enforces lexical evidence overlap, and reconstructs bounded excerpts with SHA-256 hashes. |

Authentication accepts either `X-Internal-Service-Token: <token>` or `Authorization: Bearer <token>` and compares in constant time (`hmac.compare_digest`). When both headers are sent, both must match. Missing, empty, or mismatched tokens always fail closed with `401`.

## Configuration

| Env Var | Default | Notes |
|---|---|---|
| `APP_ENV` | `development` | `development`, `test`, `staging`, or `production`. |
| `INTERNAL_SERVICE_TOKEN` | `""` | Required to be >= 24 characters in `staging`/`production` (startup fails fast otherwise). Never logged. |
| `EMBEDDING_MODEL_ID` | `det-hash-384-v1` | Pinned alongside vectors in `resource_chunks` (`ADR-012`). |
| `EMBEDDING_DIM` | `384` | Output dimension for local deterministic adapter. |
| `MAX_PDF_BYTES` | `20971520` (20 MB) | Enforced before and after base64 decoding. |
| `MAX_PDF_PAGES` | `200` | Enforced via `pypdf` before text extraction. |
| `CHUNK_TARGET_TOKENS` | `500` | Target whitespace tokens per chunk (must exceed overlap). |
| `CHUNK_OVERLAP_TOKENS` | `80` | Overlap tokens between consecutive chunks. |
| `MAX_CONTEXT_TOKENS` | `6000` | Baseline generation context token budget. |
| `MAX_OUTPUT_TOKENS` | `1000` | Baseline generation output token budget. |
| `MAX_EMBED_BATCH_SIZE` | `128` | Max items accepted per `/internal/v1/embed` call. |
| `MIN_EVIDENCE_SUPPORT_RATIO` | `0.35` | Minimum non-stopword answer token overlap with cited chunks. |
| `MAX_CITATION_EXCERPT_CHARS` | `400` | Upper bound on reconstructed trusted excerpts. |

## Security & Safety Notes

- PDFs are parsed strictly in memory (`BytesIO`, `pypdf` `strict=True`) with magic-byte (`%PDF-`), size, page-count, extracted-character, and encryption checks. No JavaScript, macros, external URLs, or disk writes occur.
- `sanitize_untrusted_text()` fences untrusted source/user text inside `<untrusted_data>` tags while stripping control chars and neutralizing delimiter tokens as defense in depth.
- Logs emit only safe counters and error codes — never raw document text, prompts, answers, or service tokens.
- Lexical evidence overlap is a deterministic baseline heuristic, not a guarantee of semantic entailment; production evaluation suites should layer reranking/entailment checks and real provider adapters behind the `Embedder` protocol.

## Local Development & Verification

```bash
cd services/ai-worker
uv sync
uv run pytest -v
```

Run locally (internal port `8090`):

```bash
APP_ENV=development INTERNAL_SERVICE_TOKEN=dev-only-token \
  uv run uvicorn studyos_ai_worker.app:create_app --factory --host 127.0.0.1 --port 8090
```

## Container Build

```bash
docker build -t studyos-ai-worker services/ai-worker
docker run --rm -p 127.0.0.1:8090:8090 \
  -e APP_ENV=production \
  -e INTERNAL_SERVICE_TOKEN="$(openssl rand -hex 24)" \
  studyos-ai-worker
```
