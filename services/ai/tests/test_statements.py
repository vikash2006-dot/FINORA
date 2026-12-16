from pathlib import Path
import io
import json
import os
import subprocess
import sys

import pytest

from app.statement.worker import ParseError, parse, money

FIXTURE = Path(__file__).parent / "fixtures/reference.csv"


def test_reference_and_opening_metadata():
    result = parse(FIXTURE.read_bytes(), "csv")
    assert result["opening"] == "10000.00"
    assert result["closing"] == "42500.00"
    assert len(result["rows"]) == 7
    assert result["invalidRows"] == 0
    assert result["rows"][0]["amount"] == "40000.00"
    assert result["rows"][-1]["direction"] == "credit"


def test_mapping_and_signed_amount():
    raw = b"When;Narrative;Value\n01/12/2026;Example;-100.25\n"
    assert parse(raw, "csv")["state"] == "needs_mapping"
    result = parse(raw, "csv", {"date": 0, "description": 1, "amount": 2})
    assert result["rows"][0]["amount"] == "100.25"
    assert result["rows"][0]["direction"] == "debit"


@pytest.mark.parametrize("value", ["1.001", "1e3", "1,00", "-1", "12,345,67.12", "NaN"])
def test_rejects_invalid_money(value):
    with pytest.raises(ParseError):
        money(value)


def fixture_pdf(lines):
    text = "\n".join(f"1 0 0 1 30 {760-i*20} Tm ({line}) Tj" for i, line in enumerate(lines))
    stream = ("BT /F1 10 Tf\n"+text+"\nET").encode()
    parts = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
        f"<< /Length {len(stream)} >>\nstream\n".encode()+stream+b"\nendstream",
    ]
    data = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for i, obj in enumerate(parts, 1):
        offsets.append(len(data))
        data.extend(f"{i} 0 obj\n".encode()+obj+b"\nendobj\n")
    xref = len(data)
    data.extend(b"xref\n0 6\n0000000000 65535 f \n")
    for offset in offsets[1:]:
        data.extend(f"{offset:010d} 00000 n \n".encode())
    data.extend(f"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    return bytes(data)


@pytest.mark.parametrize("algorithm", ["RC4-128", "AES-128", "AES-256"])
def test_text_pdf_and_password(algorithm):
    from pypdf import PdfReader, PdfWriter
    raw = fixture_pdf(["Opening balance: 10000.00", "Date | Description | Debit | Credit | Balance",
                       "2026-12-01 | Salary | | 40000.00 | 50000.00", "Closing balance: 50000.00"])
    assert parse(raw, "pdf")["rows"][0]["amount"] == "40000.00"
    writer = PdfWriter()
    writer.append_pages_from_reader(PdfReader(io.BytesIO(raw)))
    writer.encrypt("sample-key", algorithm=algorithm)
    out = io.BytesIO()
    writer.write(out)
    with pytest.raises(ParseError, match="password_required"):
        parse(out.getvalue(), "pdf")
    with pytest.raises(ParseError, match="incorrect_password"):
        parse(out.getvalue(), "pdf", password="wrong")
    assert parse(out.getvalue(), "pdf", password="sample-key")["opening"] == "10000.00"


def test_subprocess_returns_safe_invalid_document_code():
    worker=Path(__file__).parents[1] / "app/statement/worker.py"
    run=subprocess.run([sys.executable, "-I", str(worker)], input=b'{"format":"pdf"}\n%PDF-malformed',
                       env={"PATH":os.defpath}, capture_output=True, timeout=12, check=True)
    assert json.loads(run.stdout) == {"state":"failed", "code":"invalid_document"}



def test_rejects_control_bytes_and_excess_rows():
    with pytest.raises(ParseError, match="invalid_controls"):
        parse(b"Date,Description,Amount\n2026-12-01,Pass\x00Fail,1.00", "csv")
    oversized = b"Date,Description,Amount\n" + b"2026-12-01,Example,1.00\n" * 1001
    with pytest.raises(ParseError, match="review_row_limit"):
        parse(oversized, "csv")


def test_rejects_active_pdf_and_excess_pages():
    from pypdf import PdfWriter
    active = PdfWriter()
    active.add_blank_page(width=612, height=792)
    active.add_js("void(0)")
    out = io.BytesIO()
    active.write(out)
    with pytest.raises(ParseError, match="unsupported_pdf_features"):
        parse(out.getvalue(), "pdf")
    pages = PdfWriter()
    for _ in range(31):
        pages.add_blank_page(width=612, height=792)
    out = io.BytesIO()
    pages.write(out)
    with pytest.raises(ParseError, match="page_limit"):
        parse(out.getvalue(), "pdf")
