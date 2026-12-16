"""Bounded, stdin-only statement parser. No credentials or ledger access."""
import csv
from datetime import datetime
from decimal import Decimal
from io import BytesIO, StringIO
import json
import re
import sys
import resource
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

LIMIT = 2 * 1024 * 1024
HEADERS = {
    "date": ("date", "transactiondate", "txndate", "valuedate", "postingdate"),
    "description": ("description", "narration", "particulars", "details", "transactiondetails"),
    "debit": ("debit", "withdrawal", "withdrawals", "debitamount", "withdrawalamt", "withdrawalamount"),
    "credit": ("credit", "deposit", "deposits", "creditamount", "depositamt", "depositamount"),
    "amount": ("amount", "transactionamount", "txnamount"),
    "direction": ("direction", "type", "drcr", "creditdebit"),
    "balance": ("balance", "runningbalance", "closingbalance", "availablebalance"),
    "currency": ("currency", "ccy"),
    "reference": ("reference", "ref", "utr", "transactionid", "chequeno", "refno"),
}


class ParseError(Exception):
    pass


def money(value, signed=False):
    value = value.strip().replace("₹", "").replace("INR", "").strip()
    if value in ("", "-", "—"):
        return None
    if "," in value and not re.fullmatch(r"-?(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?", value):
        raise ParseError("invalid_amount")
    value = value.replace(",", "")
    if not re.fullmatch(r"-?\d{1,14}(?:\.\d{1,2})?", value):
        raise ParseError("invalid_amount")
    result = Decimal(value)
    if result < 0 and not signed:
        raise ParseError("invalid_amount")
    return result


def date(value):
    for pattern in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d %b %Y", "%d-%b-%Y", "%d/%m/%y"):
        try:
            return datetime.strptime(value.strip(), pattern).date().isoformat()
        except ValueError:
            pass
    raise ParseError("invalid_date")


def raster_text(raw, pages):
    if len(pages) > 3 or any(max(float(page.mediabox.width), float(page.mediabox.height)) > 1200 for page in pages):
        raise ParseError("ocr_page_limit")
    renderer, ocr = shutil.which("pdftoppm"), shutil.which("tesseract")
    if not renderer or not ocr:
        raise ParseError("ocr_unavailable")
    with tempfile.TemporaryDirectory(prefix="finora-statement-") as directory:
        target = str(Path(directory) / "page")
        env = {"PATH": os.environ.get("PATH", os.defpath), "OMP_THREAD_LIMIT": "1"}
        try:
            subprocess.run([renderer, "-r", "125", "-png", "-f", "1", "-l", str(len(pages)), "-", target],
                           input=raw, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env, timeout=3, check=True)
            parts = []
            confidence = {}
            for image in sorted(Path(directory).glob("page-*.png")):
                if image.stat().st_size > 4 * 1024 * 1024:
                    raise ParseError("ocr_image_limit")
                output = image.with_suffix("")
                subprocess.run([ocr, str(image), str(output), "-l", "eng", "--psm", "6",
                                "-c", "preserve_interword_spaces=1", "txt", "tsv"],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env, timeout=2, check=True)
                parts.append(output.with_suffix(".txt").read_text(encoding="utf-8", errors="replace")[:50000])
                scores = csv.DictReader(output.with_suffix(".tsv").read_text(encoding="utf-8").splitlines(), delimiter="\t")
                for word in scores:
                    if word["level"] == "5" and word["text"] and word["conf"] not in (None, "-1"):
                        score = int(Decimal(word["conf"]))
                        token = word["text"].strip().casefold()
                        confidence[token] = min(score, confidence.get(token, score))
            return "\n".join(parts), confidence
        except (subprocess.SubprocessError, OSError):
            raise ParseError("ocr_failed") from None


def pdf_text(raw, password, enable_ocr=False):
    from pypdf import PdfReader
    reader = PdfReader(BytesIO(raw), strict=True)
    if reader.is_encrypted:
        if not password:
            raise ParseError("password_required")
        try:
            if not reader.decrypt(password):
                raise ParseError("incorrect_password")
        except NotImplementedError:
            raise ParseError("unsupported_encryption") from None
    root = reader.trailer["/Root"]
    if any(key in root for key in ("/OpenAction", "/AA", "/AcroForm", "/Names")):
        raise ParseError("unsupported_pdf_features")
    if len(reader.pages) > 30:
        raise ParseError("page_limit")
    parts = []
    for page in reader.pages:
        if "/AA" in page or "/Annots" in page:
            raise ParseError("unsupported_pdf_features")
        text = page.extract_text(extraction_mode="layout") or ""
        parts.append(text)
        if sum(map(len, parts)) > 150_000:
            raise ParseError("text_limit")
    result = "\n".join(parts)
    if not result.strip():
        if not enable_ocr:
            raise ParseError("text_layer_required")
        if reader.is_encrypted:
            raise ParseError("encrypted_scan_unsupported")
        return raster_text(raw, reader.pages)
    return result, None


def pdf_rows(text):
    starts = None
    for line in text.splitlines():
        if not line.strip():
            continue
        if "|" in line:
            yield line.strip().split("|")
            continue
        if re.match(r"^\s*(opening|closing) balance", line, re.I):
            yield [line.strip()]
            continue
        parts = list(re.finditer(r"\S(?:.*?\S)?(?= {2,}|$)", line))
        if not parts:
            continue
        if re.sub(r"[^a-z]", "", parts[0].group().lower()) in HEADERS["date"]:
            starts = [part.start() for part in parts]
        if starts and (re.match(r"^\s*\d", line) or line[starts[0]:].lower().startswith("date")):
            yield [line[start:end].strip() for start, end in zip(starts, starts[1:] + [len(line)])]
        elif starts is None:
            yield [part.group() for part in parts]


def parse(raw, form, mapping=None, password=None, enable_ocr=False):
    ocr_words = None
    # Fixed-width text PDF adapter. The supported template has a header and distinct columns.
    if form == "pdf":
        text, ocr_words = pdf_text(raw, password, enable_ocr)
        rows = list(pdf_rows(text))
    else:
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw.decode("cp1252")
        if re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", text):
            raise ParseError("invalid_controls")
        csv.field_size_limit(4096)
        try:
            dialect = csv.Sniffer().sniff(text[:8192], delimiters=",;\t")
        except csv.Error:
            dialect = csv.excel
        rows = list(csv.reader(StringIO(text, newline=""), dialect, strict=True))
    if len(rows) > 10002:
        raise ParseError("row_limit")
    opening = closing = None
    checkpoint_confidence = {}
    def field_confidence(value):
        tokens = value.casefold().split()
        if ocr_words is None or not tokens or any(token not in ocr_words for token in tokens):
            return None
        return min(ocr_words[token] for token in tokens)
    header = None
    columns = {}
    output = []
    warnings = []
    for index, row in enumerate(rows, 1):
        if not row or not any(field.strip() for field in row):
            continue
        if len(row) > 60:
            raise ParseError("column_limit")
        first = row[0].strip()
        metadata = re.match(r"^(opening|closing) balance\s*[:=]?\s*(.*)", first, re.I)
        if metadata:
            value = metadata[2] or next((field for field in reversed(row[1:]) if field.strip()), "")
            parsed = money(value, signed=True)
            if ocr_words is not None:
                checkpoint_confidence[metadata[1].lower()] = field_confidence(value)
            if metadata[1].lower() == "opening":
                opening = parsed
            else:
                closing = parsed
            continue
        if header is None:
            detected = {key: i for i, field in enumerate(row) for key, aliases in HEADERS.items()
                        if re.sub(r"[^a-z]", "", field.lower()) in aliases}
            if form == "pdf" and "date" not in detected:
                continue
            header = row
            columns = mapping if mapping is not None else detected
            keys = set(columns)
            if not {"date", "description"} <= keys or not ({"debit", "credit"} & keys or "amount" in keys):
                return {"state": "needs_mapping", "columns": [x[:80] for x in row], "rows": [], "warnings": []}
            if any(not isinstance(i, int) or not 0 <= i < len(header) for i in columns.values()) or len(set(columns.values())) != len(columns):
                raise ParseError("invalid_mapping")
            continue
        get = lambda key: row[columns[key]].strip() if key in columns and columns[key] < len(row) else ""
        try:
            effective = date(get("date"))
            if get("currency").upper() not in ("", "INR", "₹"):
                raise ParseError("unsupported_currency")
            description = re.sub(r"\s+", " ", get("description")).strip()
            if not description:
                raise ParseError("description_required")
            debit, credit = money(get("debit")), money(get("credit"))
            if "amount" in columns:
                signed = money(get("amount"), signed=True) or Decimal(0)
                direction = get("direction").lower()
                if "direction" in columns:
                    if direction not in ("dr", "cr", "debit", "credit", "withdrawal", "deposit") or signed < 0:
                        raise ParseError("invalid_direction")
                    debit, credit = (signed, 0) if direction in ("dr", "debit", "withdrawal") else (0, signed)
                else:
                    debit, credit = max(-signed, 0), max(signed, 0)
            if bool(debit) == bool(credit):
                raise ParseError("invalid_direction")
            balance = money(get("balance"), signed=True)
            ocr_fields = {"ocrFields": {
                "date": field_confidence(get("date")),
                "description": field_confidence(get("description")),
                "amount": field_confidence(get("amount") or get("debit") or get("credit")),
                "direction": field_confidence(get("direction")),
                "balance": field_confidence(get("balance")),
                "reference": field_confidence(get("reference")),
            }} if ocr_words is not None else {}
            output.append({**ocr_fields, "position": index, "date": effective, "description": description[:400],
                           "direction": "debit" if debit else "credit", "amount": f"{debit or credit:.2f}",
                           "balance": None if balance is None else f"{balance:.2f}", "reference": get("reference")[:160] or None})
            if len(output) > 1000:
                raise ParseError("review_row_limit")
        except ParseError as error:
            if str(error) == "review_row_limit":
                raise
            warnings.append({"position": index, "code": str(error)})
    if not output:
        raise ParseError("no_transactions")
    return {"state": "review", "columns": [x[:80] for x in header], "rows": output, "warnings": warnings[:100],
            "invalidRows": len(warnings), "opening": None if opening is None else f"{opening:.2f}",
            "closing": None if closing is None else f"{closing:.2f}", "ocrConfidence": None if ocr_words is None else min(ocr_words.values(), default=0),
            "ocrCheckpoints": checkpoint_confidence,
            "parser": "pdf-ocr-generic-v1" if ocr_words is not None else form + "-generic-v1"}


if __name__ == "__main__":
    try:
        resource.setrlimit(resource.RLIMIT_CPU, (7, 8))
        resource.setrlimit(resource.RLIMIT_NOFILE, (32, 32))
        if sys.platform != "darwin":
            resource.setrlimit(resource.RLIMIT_AS, (384 * 1024**2, 384 * 1024**2))
        options = json.loads(sys.stdin.buffer.readline(8192))
        raw = sys.stdin.buffer.read(LIMIT + 1)
        if not raw or len(raw) > LIMIT:
            raise ParseError("document_size")
        result = parse(raw, options["format"], options.get("mapping"), options.get("password"), options.get("ocr", False))
    except ParseError as error:
        result = {"state": "failed", "code": str(error)}
    except Exception:
        result = {"state": "failed", "code": "invalid_document"}
    print(json.dumps(result, ensure_ascii=True))
