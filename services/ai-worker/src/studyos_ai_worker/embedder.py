from __future__ import annotations

import hashlib
import math
import re
from collections import Counter
from typing import Protocol, runtime_checkable

_WORD_RE = re.compile(r"[^\W_]+", re.UNICODE)
DEFAULT_MODEL_ID = "det-hash-384-v1"
DEFAULT_DIM = 384


@runtime_checkable
class Embedder(Protocol):
    """Provider-independent text embedding interface (see ADR-006, ADR-012)."""

    model_id: str
    dim: int

    def embed_texts(self, texts: list[str]) -> list[list[float]]: ...


class DeterministicHashEmbedder:
    """Offline, dependency-free signed BLAKE2b feature-hashing embedder.

    Produces deterministic L2-normalized unit vectors for local development and CI
    testing without external API keys or ML runtimes. Not a substitute for a
    semantic production embedding model (swappable via `model_id` per ADR-012).
    """

    def __init__(self, dim: int = DEFAULT_DIM, model_id: str = DEFAULT_MODEL_ID) -> None:
        if dim < 8:
            raise ValueError("Embedding dimension must be at least 8.")
        if not model_id.strip():
            raise ValueError("model_id must not be blank.")
        self.dim = dim
        self.model_id = model_id

    def _project_feature(self, vec: list[float], feature: str, weight: float) -> None:
        digest = hashlib.blake2b(feature.encode("utf-8"), digest_size=8).digest()
        bucket = int.from_bytes(digest[:4], "little") % self.dim
        sign = 1.0 if (digest[4] & 1) == 0 else -1.0
        vec[bucket] += sign * weight

    def _embed_one(self, text: str) -> list[float]:
        tokens = _WORD_RE.findall(text.lower())
        if not tokens:
            return [0.0] * self.dim

        vec = [0.0] * self.dim
        unigrams = Counter(tokens)
        for token, count in unigrams.items():
            self._project_feature(vec, f"u:{token}", 1.0 + math.log(count))

        if len(tokens) >= 2:
            bigrams = Counter(f"{tokens[i]}_{tokens[i + 1]}" for i in range(len(tokens) - 1))
            for bigram, count in bigrams.items():
                self._project_feature(vec, f"b:{bigram}", 0.5 * (1.0 + math.log(count)))

        norm_sq = sum(v * v for v in vec)
        if norm_sq == 0.0:
            return [0.0] * self.dim

        inv_norm = 1.0 / math.sqrt(norm_sq)
        return [v * inv_norm for v in vec]

    def embed_texts(self, texts: list[str]) -> list[list[float]]:
        return [self._embed_one(text) for text in texts]


def cosine_similarity(a: list[float], b: list[float]) -> float:
    """Compute cosine similarity between two equal-length vectors."""
    if len(a) != len(b):
        raise ValueError("Vectors must have equal length.")
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(y * y for y in b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return sum(x * y for x, y in zip(a, b, strict=True)) / (norm_a * norm_b)
