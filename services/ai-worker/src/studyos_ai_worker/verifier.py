from __future__ import annotations

import hashlib
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

ABSTENTION_MESSAGE = (
    "I don't have enough verified evidence in the selected sources to answer that question."
)

AnswerStatus = Literal["grounded", "abstained"]

_CONTROL_CHARS_RE = re.compile(
    r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f"
    r"\u00ad\u034f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]"
)
_CITATION_MARKER_RE = re.compile(r"\[\s*(\d+)\s*\]")
_TOKEN_RE = re.compile(r"[^\W_]+", re.UNICODE)
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+|\n+")
_ROLE_TOKEN_RE = re.compile(
    r"(?:\[\s*/?\s*INST\s*\]"
    r"|<<\s*/?\s*SYS\s*>>"
    r"|<\|[^|]{0,200}\|>"
    r"|</?\s*(?:system|user|assistant|human|developer|instructions?|prompt|tool_call|tool_response|untrusted_data)\s*>"
    r"|###[ \t]*(?:system|user|assistant|human|developer|instructions?)[ \t]*:?"
    r"|^[ \t]*(?:system|user|assistant|human|developer|instructions?)[ \t]*:)",
    re.IGNORECASE | re.MULTILINE,
)

_NEGATION_TOKENS = frozenset({"no", "not", "never", "without"})

_STOPWORDS = frozenset(
    {
        "a", "about", "after", "all", "also", "an", "and", "any", "are", "as", "at",
        "be", "because", "been", "before", "being", "between", "both", "but", "by",
        "can", "could", "did", "do", "does", "done", "each", "for", "from", "had",
        "has", "have", "having", "he", "her", "here", "his", "how", "if", "in",
        "into", "is", "it", "its", "just", "may", "might", "more", "most", "must",
        "of", "on", "only", "or", "other", "our", "out", "over",
        "should", "so", "some", "such", "than", "that", "the", "their", "them",
        "then", "there", "these", "they", "this", "those", "through", "to", "under",
        "up", "use", "used", "using", "very", "was", "we", "were", "what", "when",
        "where", "which", "while", "who", "will", "with", "would", "you", "your",
    }
)


@dataclass(frozen=True, slots=True)
class AuthorizedChunk:
    chunk_id: str
    resource_id: str
    version_id: str
    page_start: int
    page_end: int
    text: str
    heading: str | None = None


@dataclass(frozen=True, slots=True)
class VerifiedCitation:
    ordinal: int
    resource_id: str
    version_id: str
    chunk_id: str
    page_start: int
    page_end: int
    excerpt: str
    excerpt_hash: str


@dataclass(frozen=True, slots=True)
class VerifiedAnswer:
    status: AnswerStatus
    answer: str
    citations: list[VerifiedCitation]
    reason: str
    support_ratio: float


def sanitize_untrusted_text(text: str) -> str:
    """Wrap untrusted document or user text inside an explicit XML data-boundary fence.

    This strips control characters, neutralizes common prompt-role delimiter tokens,
    and XML-escapes `&`, `<`, and `>` so untrusted input cannot break out of the
    `<untrusted_data>` fence. This is defense in depth only — authorization checks
    and post-generation citation verification remain mandatory.
    """
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    normalized = _CONTROL_CHARS_RE.sub("", normalized)
    normalized = _ROLE_TOKEN_RE.sub("[filtered-delimiter]", normalized)
    escaped = normalized.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return f"<untrusted_data>\n{escaped}\n</untrusted_data>"


def _extract_content_tokens(text: str) -> set[str]:
    stripped = _CITATION_MARKER_RE.sub(" ", text)
    return {
        tok
        for tok in _TOKEN_RE.findall(stripped.lower())
        if (len(tok) >= 2 or tok.isdigit()) and tok not in _STOPWORDS
    }


def _has_negation_mismatch(
    cleaned_answer: str,
    answer_tokens: set[str],
    cited_chunks: Sequence[AuthorizedChunk],
    evidence_tokens: set[str],
) -> bool:
    """Detect unsupported or flipped negation tokens relative to cited evidence."""
    answer_negations = answer_tokens & _NEGATION_TOKENS
    evidence_negations = evidence_tokens & _NEGATION_TOKENS
    if answer_negations - evidence_negations:
        return True

    evidence_segments = [
        (seg_tokens, seg_tokens & _NEGATION_TOKENS)
        for chunk in cited_chunks
        for seg in _SENTENCE_SPLIT_RE.split(chunk.text)
        if (seg_tokens := _extract_content_tokens(seg))
    ]
    if not evidence_segments:
        return False

    for ans_seg in _SENTENCE_SPLIT_RE.split(cleaned_answer):
        ans_seg_tokens = _extract_content_tokens(ans_seg)
        if not ans_seg_tokens:
            continue
        best_ev_tokens, best_ev_neg = max(
            evidence_segments,
            key=lambda item: len(ans_seg_tokens & item[0]),
        )
        if not (ans_seg_tokens & best_ev_tokens):
            continue
        ans_seg_neg = ans_seg_tokens & _NEGATION_TOKENS
        if bool(ans_seg_neg) != bool(best_ev_neg):
            return True

    return False


def _reconstruct_excerpt(chunk_text: str, answer_tokens: set[str], max_chars: int) -> str:
    """Select the highest-overlap bounded excerpt strictly from trusted chunk text."""
    cleaned = _CONTROL_CHARS_RE.sub("", chunk_text).replace("\r\n", "\n").replace("\r", "\n").strip()
    if not cleaned:
        return ""
    if len(cleaned) <= max_chars:
        return cleaned

    segments = [seg.strip() for seg in _SENTENCE_SPLIT_RE.split(cleaned) if seg.strip()]
    if segments:
        best_seg = max(
            segments,
            key=lambda seg: len(_extract_content_tokens(seg) & answer_tokens),
        )
        candidate = best_seg if (_extract_content_tokens(best_seg) & answer_tokens) else cleaned
    else:
        candidate = cleaned

    if len(candidate) <= max_chars:
        return candidate

    cutoff = candidate.rfind(" ", 0, max_chars - 3)
    if cutoff < max_chars // 2:
        cutoff = max_chars - 3
    return candidate[:cutoff].rstrip() + "..."


def _abstain(reason: str, support_ratio: float = 0.0) -> VerifiedAnswer:
    return VerifiedAnswer(
        status="abstained",
        answer=ABSTENTION_MESSAGE,
        citations=[],
        reason=reason,
        support_ratio=round(support_ratio, 4),
    )


def verify_grounded_answer(
    raw_status: str,
    answer_text: str,
    cited_chunk_ids: Sequence[str],
    authorized_chunks_by_id: Mapping[str, AuthorizedChunk],
    *,
    min_support_ratio: float = 0.35,
    max_excerpt_chars: int = 400,
) -> VerifiedAnswer:
    """Validate a candidate AI answer strictly against caller-authorized chunks.

    Rules (ADR-006 / 04-LLD.md §8):
    - Rejects/abstains if `raw_status != "grounded"`, citations are empty, or no
      authorized chunks are provided.
    - Rejects/abstains if ANY cited chunk ID is missing from `authorized_chunks_by_id`
      (zero fabricated or unauthorized citations emitted).
    - Enforces a deterministic lexical evidence overlap threshold between answer
      claims and cited chunk texts (baseline heuristic; pair with entailment evals).
    - Reconstructs citation excerpts strictly from trusted `authorized_chunks_by_id`.
    """
    if not authorized_chunks_by_id:
        return _abstain("NO_AUTHORIZED_CHUNKS")

    if raw_status != "grounded":
        return _abstain("MODEL_ABSTAINED")

    if not cited_chunk_ids:
        return _abstain("NO_CITATIONS")

    unique_ids: list[str] = []
    seen: set[str] = set()
    for cid in cited_chunk_ids:
        chunk = authorized_chunks_by_id.get(cid)
        if not cid or chunk is None or chunk.chunk_id != cid:
            return _abstain("UNAUTHORIZED_OR_FABRICATED_CITATION")
        if cid not in seen:
            seen.add(cid)
            unique_ids.append(cid)

    cleaned_answer = _CONTROL_CHARS_RE.sub("", answer_text).strip()
    answer_tokens = _extract_content_tokens(cleaned_answer)
    if not cleaned_answer or not answer_tokens:
        return _abstain("EMPTY_ANSWER")

    cited_chunks = [authorized_chunks_by_id[cid] for cid in unique_ids]
    evidence_tokens = _extract_content_tokens(" ".join(c.text for c in cited_chunks))
    support_ratio = len(answer_tokens & evidence_tokens) / len(answer_tokens)

    max_ordinal = len(cited_chunks)
    for marker_match in _CITATION_MARKER_RE.finditer(cleaned_answer):
        marker_ordinal = int(marker_match.group(1))
        if marker_ordinal < 1 or marker_ordinal > max_ordinal:
            return _abstain("INVALID_CITATION_MARKER", support_ratio=support_ratio)

    if _has_negation_mismatch(cleaned_answer, answer_tokens, cited_chunks, evidence_tokens):
        return _abstain("NEGATION_MISMATCH", support_ratio=support_ratio)

    if support_ratio < min_support_ratio:
        return _abstain("INSUFFICIENT_EVIDENCE", support_ratio=support_ratio)

    citations: list[VerifiedCitation] = []
    for ordinal, chunk in enumerate(cited_chunks, start=1):
        excerpt = _reconstruct_excerpt(chunk.text, answer_tokens, max_excerpt_chars)
        excerpt_hash = hashlib.sha256(excerpt.encode("utf-8")).hexdigest()
        citations.append(
            VerifiedCitation(
                ordinal=ordinal,
                resource_id=chunk.resource_id,
                version_id=chunk.version_id,
                chunk_id=chunk.chunk_id,
                page_start=chunk.page_start,
                page_end=chunk.page_end,
                excerpt=excerpt,
                excerpt_hash=excerpt_hash,
            )
        )

    return VerifiedAnswer(
        status="grounded",
        answer=cleaned_answer,
        citations=citations,
        reason="GROUNDED",
        support_ratio=round(support_ratio, 4),
    )
