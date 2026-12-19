from __future__ import annotations

import io

import pypdf
import pytest
from pypdf import PdfWriter
from pypdf.errors import DependencyError, LimitReachedError, ParseError
from pypdf.generic import (
    DecodedStreamObject,
    DictionaryObject,
    NameObject,
)

from studyos_ai_worker import pdf_parser
from studyos_ai_worker.pdf_parser import PdfParseError, parse_pdf_bytes


def _escape_pdf_text(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def make_pdf_bytes(page_texts: list[str], *, encrypt_password: str | None = None) -> bytes:
    """Create a real minimal PDF in memory using only pypdf."""
    writer = PdfWriter()
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    font_ref = writer._add_object(font)

    for text in page_texts:
        page = writer.add_blank_page(width=612, height=792)
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font_ref})}
        )
        if text:
            stream = DecodedStreamObject()
            safe_text = _escape_pdf_text(text)
            stream.set_data(f"BT /F1 12 Tf 72 720 Td ({safe_text}) Tj ET".encode("latin-1"))
            page[NameObject("/Contents")] = writer._add_object(stream)

    if encrypt_password is not None:
        writer.encrypt(encrypt_password)

    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def test_parse_valid_multipage_pdf() -> None:
    pdf_bytes = make_pdf_bytes(["Introduction to StudyOS.", "Second page invariant notes."])
    parsed = parse_pdf_bytes(pdf_bytes, max_bytes=1024 * 1024, max_pages=10)

    assert parsed.page_count == 2
    assert len(parsed.pages) == 2
    assert parsed.pages[0].page_number == 1
    assert "Introduction to StudyOS." in parsed.pages[0].text
    assert parsed.pages[1].page_number == 2
    assert "Second page invariant notes." in parsed.pages[1].text


def test_rejects_invalid_magic_header() -> None:
    with pytest.raises(PdfParseError) as exc_info:
        parse_pdf_bytes(b"NOT-A-PDF-DOCUMENT", max_bytes=1024, max_pages=10)
    assert exc_info.value.code == "INVALID_MAGIC"


def test_rejects_oversize_pdf() -> None:
    pdf_bytes = make_pdf_bytes(["Small page."])
    with pytest.raises(PdfParseError) as exc_info:
        parse_pdf_bytes(pdf_bytes, max_bytes=len(pdf_bytes) - 1, max_pages=10)
    assert exc_info.value.code == "FILE_TOO_LARGE"


def test_rejects_over_page_limit() -> None:
    pdf_bytes = make_pdf_bytes(["Page one", "Page two", "Page three"])
    with pytest.raises(PdfParseError) as exc_info:
        parse_pdf_bytes(pdf_bytes, max_bytes=1024 * 1024, max_pages=2)
    assert exc_info.value.code == "TOO_MANY_PAGES"


def test_rejects_empty_no_text_pdf() -> None:
    pdf_bytes = make_pdf_bytes(["", "   "])
    with pytest.raises(PdfParseError) as exc_info:
        parse_pdf_bytes(pdf_bytes, max_bytes=1024 * 1024, max_pages=10)
    assert exc_info.value.code == "NO_EXTRACTABLE_TEXT"


def test_rejects_corrupt_pdf_stream() -> None:
    with pytest.raises(PdfParseError) as exc_info:
        parse_pdf_bytes(b"%PDF-1.7\n%corrupt\n1 0 obj << /Broken", max_bytes=1024, max_pages=10)
    assert exc_info.value.code == "CORRUPT_PDF"


def test_rejects_encrypted_pdf() -> None:
    pdf_bytes = make_pdf_bytes(["Top secret lecture notes."], encrypt_password="secret")
    with pytest.raises(PdfParseError) as exc_info:
        parse_pdf_bytes(pdf_bytes, max_bytes=1024 * 1024, max_pages=10)
    assert exc_info.value.code == "ENCRYPTED_PDF"


def test_applies_hardened_pypdf_configuration(monkeypatch: pytest.MonkeyPatch) -> None:
    observed: dict[str, object] = {}

    class _FakePage:
        def extract_text(self) -> str:
            cfg = pypdf.get_configuration()
            observed["zlib_max"] = cfg.zlib_maximum_output_length
            observed["ascii85_max"] = cfg.ascii85_maximum_output_length
            observed["jbig2dec"] = cfg.jbig2dec_binary
            return "safe text"

    class _FakeReader:
        is_encrypted = False
        pages = [_FakePage()]

        def __init__(self, *_args: object, **_kwargs: object) -> None:
            pass

    monkeypatch.setattr(pdf_parser, "PdfReader", _FakeReader)
    parsed = parse_pdf_bytes(b"%PDF-1.7\nfake", max_bytes=1024, max_pages=10)
    assert parsed.page_count == 1
    assert observed["zlib_max"] == 10_000_000
    assert observed["ascii85_max"] == 16_000_000
    assert observed["jbig2dec"] is None


@pytest.mark.parametrize(
    ("exc", "expected_code"),
    [
        (LimitReachedError("stream limit"), "FILE_TOO_LARGE"),
        (ParseError("bad syntax"), "CORRUPT_PDF"),
        (DependencyError("missing codec"), "CORRUPT_PDF"),
    ],
)
def test_maps_pypdf_errors_to_typed_pdf_parse_error(
    monkeypatch: pytest.MonkeyPatch,
    exc: Exception,
    expected_code: str,
) -> None:
    class _ExplodingPage:
        def extract_text(self) -> str:
            raise exc

    class _FakeReader:
        is_encrypted = False
        pages = [_ExplodingPage()]

        def __init__(self, *_args: object, **_kwargs: object) -> None:
            pass

    monkeypatch.setattr(pdf_parser, "PdfReader", _FakeReader)
    with pytest.raises(PdfParseError) as exc_info:
        parse_pdf_bytes(b"%PDF-1.7\nfake", max_bytes=1024, max_pages=10)
    assert exc_info.value.code == expected_code
