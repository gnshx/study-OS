from __future__ import annotations

import math

from studyos_ai_worker.embedder import DeterministicHashEmbedder, Embedder, cosine_similarity


def test_embedder_protocol_determinism_dimension_and_norm() -> None:
    embedder = DeterministicHashEmbedder(dim=384, model_id="det-hash-384-v1")
    assert isinstance(embedder, Embedder)

    texts = [
        "Gradient descent updates parameters along the negative gradient of the loss.",
        "   ",
    ]
    first = embedder.embed_texts(texts)
    second = embedder.embed_texts(texts)

    assert first == second
    assert len(first) == 2
    assert len(first[0]) == 384
    assert len(first[1]) == 384

    norm = math.sqrt(sum(v * v for v in first[0]))
    assert math.isclose(norm, 1.0, rel_tol=1e-9, abs_tol=1e-9)
    assert first[1] == [0.0] * 384


def test_similar_texts_score_higher_cosine_than_unrelated() -> None:
    embedder = DeterministicHashEmbedder(dim=384, model_id="det-hash-384-v1")
    query, related, unrelated = embedder.embed_texts(
        [
            "gradient descent optimizes neural network loss functions",
            "neural network optimization using stochastic gradient descent",
            "sourdough bread fermentation requires flour water and warm ovens",
        ]
    )

    sim_related = cosine_similarity(query, related)
    sim_unrelated = cosine_similarity(query, unrelated)
    assert sim_related > sim_unrelated
    assert sim_related > 0.25
    assert sim_unrelated < 0.15


def test_embed_empty_batch() -> None:
    embedder = DeterministicHashEmbedder()
    assert embedder.embed_texts([]) == []
