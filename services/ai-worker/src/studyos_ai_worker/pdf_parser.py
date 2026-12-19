from __future__ import annotations

import io
import struct
import zlib
from dataclasses import dataclass
from typing import Literal

from pypdf import PdfReader, apply_configuration
from pypdf.errors import (
    DependencyError,
    FileNotDecryptedError,
    LimitReachedError,
    ParseError,
    PdfReadError,
    PdfStreamError,
    PyPdfError,
)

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

_SAFE_PYPDF_LIMITS: dict[str, int | str | None] = {
    "maximum_declared_stream_length": 16_000_000,
    "array_based_stream_maximum_output_length": 16_000_000,
    "array_maximum_element_count": 20_000,
    "dictionary_maximum_element_count": 20_000,
    "jbig2_maximum_output_length": 10_000_000,
    "lzw_maximum_output_length": 10_000_000,
    "run_length_maximum_output_length": 10_000_000,
    "zlib_maximum_output_length": 10_000_000,
    "zlib_maximum_recovery_input_length": 1_000_000,
    "brotli_maximum_output_length": 10_000_000,
    "ascii85_maximum_output_length": 16_000_000,
    "flate_maximum_columns": 50_000,
    "flate_maximum_row_length": 500_000,
    "image_maximum_buffer_size": 16_000_000,
    "stream_filters_maximum_length": 8,
    "stream_decoding_work_maximum_length": 32_000_000,
    "stream_parsing_work_maximum_count": 500_000,
    "xmp_maximum_input_length": 1_000_000,
    "xmp_maximum_element_count": 10_000,
    "xmp_maximum_nesting_depth": 32,
    "page_tree_maximum_entries": 10_000,
    "page_tree_maximum_depth": 32,
    "page_tree_maximum_page_entries": 200_000,
    "embedded_files_maximum_count": 10,
    "embedded_files_maximum_output_length": 1_000_000,
    "xform_maximum_invocations_per_extraction": 500,
    "xfa_decoding_work_maximum_length": 10_000_000,
    "jbig2dec_binary": None,
}

_CORRUPT_EXCEPTIONS = (
    ParseError,
    PdfReadError,
    PdfStreamError,
    PyPdfError,
    DependencyError,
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

    with apply_configuration(**_SAFE_PYPDF_LIMITS):
        try:
            reader = PdfReader(io.BytesIO(data), strict=True)
        except FileNotDecryptedError as exc:
            raise PdfParseError("ENCRYPTED_PDF", "Encrypted PDFs are not supported.") from exc
        except LimitReachedError as exc:
            raise PdfParseError(
                "FILE_TOO_LARGE",
                "PDF exceeds safe parsing or decompression limits.",
            ) from exc
        except _CORRUPT_EXCEPTIONS as exc:
            raise PdfParseError("CORRUPT_PDF", "PDF structure is malformed or unreadable.") from exc

        if reader.is_encrypted:
            raise PdfParseError("ENCRYPTED_PDF", "Encrypted PDFs are not supported.")

        try:
            page_count = len(reader.pages)
        except FileNotDecryptedError as exc:
            raise PdfParseError("ENCRYPTED_PDF", "Encrypted PDFs are not supported.") from exc
        except LimitReachedError as exc:
            raise PdfParseError(
                "FILE_TOO_LARGE",
                "PDF exceeds safe parsing or decompression limits.",
            ) from exc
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
            except LimitReachedError as exc:
                raise PdfParseError(
                    "FILE_TOO_LARGE",
                    f"Content stream on page {page_number} exceeds safe decompression limits.",
                ) from exc
            except DependencyError as exc:
                raise PdfParseError(
                    "CORRUPT_PDF",
                    f"Page {page_number} requires an unsupported codec dependency.",
                ) from exc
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
