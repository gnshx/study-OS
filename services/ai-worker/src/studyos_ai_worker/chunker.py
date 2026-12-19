from __future__ import annotations

import hashlib
import math
import re
from collections.abc import Sequence
from dataclasses import dataclass

from studyos_ai_worker.pdf_parser import ParsedPage

MIN_TARGET_TOKENS = 32
DEFAULT_MAX_CHUNKS = 1000

_TOKEN_RE = re.compile(r"\S+")
_MARKDOWN_HEADING_RE = re.compile(r"^#{1,6}\s+(.+)$")
_NUMBERED_HEADING_RE = re.compile(r"^\d+(?:\.\d+)*\.?\s+[A-Z][^\n]{0,100}$")
_NAMED_HEADING_RE = re.compile(r"^(?:Chapter|Section|Appendix|Part)\s+[A-Za-z0-9]+[:.\-\s]*.*$")
_TRAILING_SENTENCE_PUNCT = (".", ",", ";", "!", "?")
_PAGE_SEPARATOR = "\n\n"
_MAX_HEADING_CHARS = 160


@dataclass(frozen=True, slots=True)
class DocumentChunk:
    chunk_index: int
    page_start: int
    page_end: int
    char_start: int
    char_end: int
    heading: str | None
    text: str
    token_count: int
    fingerprint: str


@dataclass(frozen=True, slots=True)
class _TokenSpan:
    page_number: int
    start: int
    end: int


def _detect_heading(line: str) -> str | None:
    stripped = line.strip()
    if not (2 <= len(stripped) <= 120):
        return None
    if len(stripped.split()) > 12:
        return None

    md_match = _MARKDOWN_HEADING_RE.match(stripped)
    if md_match:
        return md_match.group(1).strip()[:_MAX_HEADING_CHARS]

    if stripped.endswith(_TRAILING_SENTENCE_PUNCT):
        return None

    if _NUMBERED_HEADING_RE.match(stripped) or _NAMED_HEADING_RE.match(stripped):
        return stripped[:_MAX_HEADING_CHARS]

    alpha_chars = [ch for ch in stripped if ch.isalpha()]
    if len(alpha_chars) >= 3 and stripped == stripped.upper():
        return stripped[:_MAX_HEADING_CHARS]

    return None


def _compute_fingerprint(
    *,
    page_start: int,
    page_end: int,
    heading: str | None,
    text: str,
) -> str:
    payload = f"v1\n{page_start}:{page_end}\n{heading or ''}\n{text}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def chunk_pages(
    pages: Sequence[ParsedPage],
    *,
    target_tokens: int = 500,
    overlap_tokens: int = 80,
    max_chunks: int = DEFAULT_MAX_CHUNKS,
) -> list[DocumentChunk]:
    """Deterministically chunk parsed pages with whitespace tokenization and overlap.

    `char_start` and `char_end` are 0-based, end-exclusive offsets into the canonical
    document string formed by joining page texts with `\\n\\n`.
    """
    if target_tokens < MIN_TARGET_TOKENS:
        raise ValueError(f"target_tokens must be at least {MIN_TARGET_TOKENS}.")
    if overlap_tokens < 0 or overlap_tokens >= target_tokens:
        raise ValueError("overlap_tokens must satisfy 0 <= overlap_tokens < target_tokens.")
    min_step = max(16, target_tokens // 4)
    step = target_tokens - overlap_tokens
    if step < min_step:
        raise ValueError(
            f"Chunk step (target_tokens - overlap_tokens) must be at least {min_step}."
        )
    if max_chunks < 1:
        raise ValueError("max_chunks must be at least 1.")

    if not pages:
        return []

    parts: list[str] = []
    tokens: list[_TokenSpan] = []
    headings: list[tuple[int, str]] = []
    cursor = 0

    for idx, page in enumerate(pages):
        if idx > 0:
            parts.append(_PAGE_SEPARATOR)
            cursor += len(_PAGE_SEPARATOR)

        page_text = page.text
        parts.append(page_text)

        line_offset = cursor
        for raw_line in page_text.split("\n"):
            heading = _detect_heading(raw_line)
            if heading is not None:
                headings.append((line_offset, heading))
            line_offset += len(raw_line) + 1

        for match in _TOKEN_RE.finditer(page_text):
            tokens.append(
                _TokenSpan(
                    page_number=page.page_number,
                    start=cursor + match.start(),
                    end=cursor + match.end(),
                )
            )
        cursor += len(page_text)

    if not tokens:
        return []

    full_text = "".join(parts)
    total_tokens = len(tokens)
    estimated_chunks = (
        1
        if total_tokens <= target_tokens
        else 1 + math.ceil((total_tokens - target_tokens) / step)
    )
    if estimated_chunks > max_chunks:
        raise ValueError(
            f"Document produces {estimated_chunks} chunks, exceeding the maximum allowed {max_chunks}."
        )

    chunks: list[DocumentChunk] = []

    heading_idx = 0
    active_heading: str | None = None
    start_idx = 0

    while start_idx < total_tokens:
        if len(chunks) >= max_chunks:
            raise ValueError(
                f"Document produces more than the maximum allowed {max_chunks} chunks."
            )
        end_idx = min(start_idx + target_tokens, total_tokens)
        first_tok = tokens[start_idx]
        last_tok = tokens[end_idx - 1]

        while heading_idx < len(headings) and headings[heading_idx][0] <= first_tok.start:
            active_heading = headings[heading_idx][1]
            heading_idx += 1

        char_start = first_tok.start
        char_end = last_tok.end
        text = full_text[char_start:char_end]
        page_start = first_tok.page_number
        page_end = last_tok.page_number

        chunks.append(
            DocumentChunk(
                chunk_index=len(chunks),
                page_start=page_start,
                page_end=page_end,
                char_start=char_start,
                char_end=char_end,
                heading=active_heading,
                text=text,
                token_count=end_idx - start_idx,
                fingerprint=_compute_fingerprint(
                    page_start=page_start,
                    page_end=page_end,
                    heading=active_heading,
                    text=text,
                ),
            )
        )

        if end_idx == total_tokens:
            break
        start_idx += step

    return chunks
