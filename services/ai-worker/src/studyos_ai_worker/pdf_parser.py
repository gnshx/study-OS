from __future__ import annotations

import io
import struct
import zlib
from dataclasses import dataclass
from typing import Literal

from pypdf import PdfReader
from pypdf.errors import FileNotDecryptedError, PdfReadError, PdfStreamError

PdfParseCode = Literal[
    "INVALID_MAGIC",
    "FILE_TOO_LARGE",
    "TOO_MANY_PAGES",
    "ENCRYPTED_PDF",
    "CORRUPT_PDF",
    "NO_EXTRACTABLE_TEXT",
]

PDF_MAGIC_PREFIX = b"%PDF-"
DEFAULT_MAX_EXTRACTED_CHARS = 5_000_000

_CORRUPT_EXCEPTIONS = (
    PdfReadError,
    PdfStreamError,
    ValueError,
    TypeError,
    KeyError,
    IndexError,
    RecursionError,
    OSError,
    zlib.error,
    struct.error,
)


class PdfParseError(Exception):
    """Typed failure raised during bounded, safe PDF parsing."""

    def __init__(self, code: PdfParseCode, message: str) -> None:
        super().__init__(message)
        self.code: PdfParseCode = code
        self.message: str = message


@dataclass(frozen=True, slots=True)
class ParsedPage:
    page_number: int
    text: str


@dataclass(frozen=True, slots=True)
class ParsedDocument:
    page_count: int
    pages: list[ParsedPage]


def _normalize_extracted_text(raw: str | None) -> str:
    if not raw:
        return ""
    cleaned = raw.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")
    return cleaned


def parse_pdf_bytes(
    data: bytes,
    *,
    max_bytes: int,
    max_pages: int,
    max_extracted_chars: int = DEFAULT_MAX_EXTRACTED_CHARS,
) -> ParsedDocument:
    """Safely parse bounded PDF bytes in memory using pypdf.

    Never executes JavaScript or macros, never writes to disk, and never fetches
    external URLs or embedded resources.
    """
    if max_bytes <= 0 or max_pages <= 0:
        raise ValueError("max_bytes and max_pages must be positive integers.")

    if len(data) > max_bytes:
        raise PdfParseError(
            "FILE_TOO_LARGE",
            f"PDF payload exceeds the maximum allowed size of {max_bytes} bytes.",
        )

    if not data.startswith(PDF_MAGIC_PREFIX):
        raise PdfParseError(
            "INVALID_MAGIC",
            "File does not begin with a valid %PDF- magic header.",
        )

    try:
        reader = PdfReader(io.BytesIO(data), strict=True)
    except FileNotDecryptedError as exc:
        raise PdfParseError("ENCRYPTED_PDF", "Encrypted PDFs are not supported.") from exc
    except _CORRUPT_EXCEPTIONS as exc:
        raise PdfParseError("CORRUPT_PDF", "PDF structure is malformed or unreadable.") from exc

    if reader.is_encrypted:
        raise PdfParseError("ENCRYPTED_PDF", "Encrypted PDFs are not supported.")

    try:
        page_count = len(reader.pages)
    except FileNotDecryptedError as exc:
        raise PdfParseError("ENCRYPTED_PDF", "Encrypted PDFs are not supported.") from exc
    except _CORRUPT_EXCEPTIONS as exc:
        raise PdfParseError("CORRUPT_PDF", "Unable to read PDF page catalog.") from exc

    if page_count == 0:
        raise PdfParseError("NO_EXTRACTABLE_TEXT", "PDF contains no pages or extractable text.")

    if page_count > max_pages:
        raise PdfParseError(
            "TOO_MANY_PAGES",
            f"PDF has {page_count} pages, exceeding the limit of {max_pages}.",
        )

    pages: list[ParsedPage] = []
    total_chars = 0

    for page_number in range(1, page_count + 1):
        try:
            raw_text = reader.pages[page_number - 1].extract_text()
        except FileNotDecryptedError as exc:
            raise PdfParseError("ENCRYPTED_PDF", "Encrypted PDFs are not supported.") from exc
        except _CORRUPT_EXCEPTIONS as exc:
            raise PdfParseError(
                "CORRUPT_PDF",
                f"Failed to decode content stream on page {page_number}.",
            ) from exc

        normalized = _normalize_extracted_text(raw_text)
        total_chars += len(normalized)
        if total_chars > max_extracted_chars:
            raise PdfParseError(
                "FILE_TOO_LARGE",
                "Extracted PDF text exceeds the safety limit.",
            )
        pages.append(ParsedPage(page_number=page_number, text=normalized))

    if all(not page.text.strip() for page in pages):
        raise PdfParseError(
            "NO_EXTRACTABLE_TEXT",
            "PDF contains no extractable text (possibly image-only/scanned).",
        )

    return ParsedDocument(page_count=page_count, pages=pages)
