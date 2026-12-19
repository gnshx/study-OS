from __future__ import annotations

import pytest

from studyos_ai_worker.chunker import chunk_pages
from studyos_ai_worker.pdf_parser import ParsedPage


def test_chunk_overlap_and_exact_span_invariants() -> None:
    words = [f"w{i:02d}" for i in range(85)]
    pages = [ParsedPage(page_number=1, text=" ".join(words))]

    chunks = chunk_pages(pages, target_tokens=32, overlap_tokens=8)

    # step=24: [0..32), [24..56), [48..80), [72..85)
    assert len(chunks) == 4
    assert [c.chunk_index for c in chunks] == [0, 1, 2, 3]
    assert chunks[0].token_count == 32
    assert chunks[1].token_count == 32
    assert chunks[2].token_count == 32
    assert chunks[3].token_count == 13

    # Overlap between adjacent chunks must be exactly the last 8 tokens of the preceding chunk.
    assert chunks[0].text.split()[-8:] == chunks[1].text.split()[:8]
    assert chunks[1].text.split()[-8:] == chunks[2].text.split()[:8]
    assert chunks[2].text.split()[-8:] == chunks[3].text.split()[:8]


def test_chunk_no_trailing_duplicate_on_exact_boundary() -> None:
    words = [f"tok{i}" for i in range(32)]
    chunks = chunk_pages(
        [ParsedPage(page_number=1, text=" ".join(words))],
        target_tokens=32,
        overlap_tokens=8,
    )
    assert len(chunks) == 1
    assert chunks[0].token_count == 32


def test_multipage_anchors_heading_and_idempotent_fingerprints() -> None:
    p1_filler = " ".join(f"alpha{i}" for i in range(20))
    p2_pre = " ".join(f"beta{i}" for i in range(30))
    p2_post = " ".join(f"gamma{i}" for i in range(40))
    pages = [
        ParsedPage(page_number=1, text=f"1. Linear Algebra\n{p1_filler}"),
        ParsedPage(page_number=2, text=f"{p2_pre}\n2. Eigenvalues\n{p2_post}"),
    ]

    first = chunk_pages(pages, target_tokens=32, overlap_tokens=8)
    second = chunk_pages(pages, target_tokens=32, overlap_tokens=8)

    assert len(first) >= 3
    assert first[0].page_start == 1
    assert first[0].page_end == 2
    assert first[0].heading == "1. Linear Algebra"

    assert any(c.page_start == 1 and c.page_end == 2 for c in first)
    assert any(c.heading == "2. Eigenvalues" for c in first)

    # Identical inputs yield byte-for-byte identical chunks and SHA-256 fingerprints.
    assert [c.fingerprint for c in first] == [c.fingerprint for c in second]
    assert all(len(c.fingerprint) == 64 for c in first)
    assert all(c.char_end > c.char_start for c in first)


def test_empty_pages_return_no_chunks() -> None:
    assert chunk_pages([ParsedPage(page_number=1, text="   \n\t ")], target_tokens=500, overlap_tokens=80) == []


def test_invalid_overlap_raises() -> None:
    with pytest.raises(ValueError):
        chunk_pages([ParsedPage(page_number=1, text="hello world")], target_tokens=32, overlap_tokens=32)


def test_rejects_tiny_target_tokens_and_step_floor() -> None:
    sample = [ParsedPage(page_number=1, text="word " * 120)]
    with pytest.raises(ValueError, match="at least 32"):
        chunk_pages(sample, target_tokens=2, overlap_tokens=1)
    with pytest.raises(ValueError, match="at least 32"):
        chunk_pages(sample, target_tokens=31, overlap_tokens=0)
    with pytest.raises(ValueError, match="Chunk step"):
        chunk_pages(sample, target_tokens=40, overlap_tokens=30)
    with pytest.raises(ValueError, match="Chunk step"):
        chunk_pages(sample, target_tokens=100, overlap_tokens=80)


def test_max_chunks_cap_raises() -> None:
    sample = [ParsedPage(page_number=1, text=" ".join(f"t{i}" for i in range(100)))]
    with pytest.raises(ValueError, match="exceeding the maximum allowed 2"):
        chunk_pages(sample, target_tokens=32, overlap_tokens=8, max_chunks=2)
