from __future__ import annotations

import pytest

from studyos_ai_worker.chunker import chunk_pages
from studyos_ai_worker.pdf_parser import ParsedPage


def test_chunk_overlap_and_exact_span_invariants() -> None:
    words = [f"w{i:02d}" for i in range(25)]
    pages = [ParsedPage(page_number=1, text=" ".join(words))]

    chunks = chunk_pages(pages, target_tokens=10, overlap_tokens=3)

    # [0..10), [7..17), [14..24), [21..25)
    assert len(chunks) == 4
    assert [c.chunk_index for c in chunks] == [0, 1, 2, 3]
    assert chunks[0].token_count == 10
    assert chunks[1].token_count == 10
    assert chunks[2].token_count == 10
    assert chunks[3].token_count == 4

    # Overlap between chunk 0 and chunk 1 must be exactly the last 3 tokens of chunk 0.
    assert chunks[0].text.split()[-3:] == chunks[1].text.split()[:3]
    assert chunks[1].text.split()[-3:] == chunks[2].text.split()[:3]
    assert chunks[2].text.split()[-3:] == chunks[3].text.split()[:3]


def test_chunk_no_trailing_duplicate_on_exact_boundary() -> None:
    words = [f"tok{i}" for i in range(10)]
    chunks = chunk_pages([ParsedPage(page_number=1, text=" ".join(words))], target_tokens=10, overlap_tokens=3)
    assert len(chunks) == 1
    assert chunks[0].token_count == 10


def test_multipage_anchors_heading_and_idempotent_fingerprints() -> None:
    pages = [
        ParsedPage(page_number=1, text="1. Linear Algebra\nvector spaces define linear combinations and basis sets"),
        ParsedPage(page_number=2, text="orthogonal projections minimize squared distance onto subspaces\n2. Eigenvalues\ncharacteristic polynomials determine spectrum"),
    ]

    first = chunk_pages(pages, target_tokens=9, overlap_tokens=3)
    second = chunk_pages(pages, target_tokens=9, overlap_tokens=3)

    assert len(first) >= 2
    assert first[0].page_start == 1
    assert first[0].page_end == 1
    assert first[0].heading == "1. Linear Algebra"

    # At least one chunk spans across page 1 -> page 2 or page 2 exists.
    assert any(c.page_end == 2 for c in first)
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
        chunk_pages([ParsedPage(page_number=1, text="hello world")], target_tokens=10, overlap_tokens=10)
