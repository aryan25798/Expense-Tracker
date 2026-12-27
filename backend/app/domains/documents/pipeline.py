"""Security validation, malware signature scanning, and structured document extraction."""

from __future__ import annotations

import csv
import io
import json
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from openpyxl import load_workbook
from pypdf import PdfReader

from app.core.errors import ValidationError

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
_EICAR_MARKER = b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"


@dataclass(frozen=True, slots=True)
class ExtractedRow:
    row_index: int
    raw_evidence: str
    tx_type: str
    occurred_at: datetime | None
    amount: Decimal | None
    currency: str
    description: str
    merchant: str | None
    confidence: Decimal
    review_status: str
    validation_notes: str | None


def scan_bytes_for_threats(data: bytes) -> tuple[bool, str | None]:
    """Scan uploaded bytes for known test malware and disguised executable headers."""
    if _EICAR_MARKER in data:
        return False, "EICAR antivirus test signature detected."
    if data.startswith(b"MZ"):
        return False, "Windows executable content is not permitted."
    if data.startswith(b"\x7fELF"):
        return False, "ELF executable content is not permitted."
    return True, None


def detect_and_validate_format(filename: str, content_type: str, data: bytes) -> str:
    """Validate upload size, extension, and magic bytes for supported formats."""
    if not data:
        raise ValidationError("Uploaded file is empty.", code="EMPTY_FILE")
    if len(data) > MAX_UPLOAD_BYTES:
        raise ValidationError(
            "Uploaded file exceeds the 10 MB limit.", code="FILE_TOO_LARGE"
        )

    ext = Path(filename).suffix.lower()
    if ext == ".png":
        if not data.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValidationError("File content does not match PNG signature.", code="INVALID_FILE")
        return "png"
    if ext in {".jpg", ".jpeg"}:
        if not data.startswith(b"\xff\xd8\xff"):
            raise ValidationError(
                "File content does not match JPEG signature.", code="INVALID_FILE"
            )
        return "jpeg"
    if ext == ".pdf":
        if not data.startswith(b"%PDF-"):
            raise ValidationError("File content does not match PDF signature.", code="INVALID_FILE")
        return "pdf"
    if ext == ".xlsx":
        if not data.startswith(b"PK\x03\x04"):
            raise ValidationError(
                "File content does not match XLSX archive signature.", code="INVALID_FILE"
            )
        return "xlsx"
    if ext == ".csv":
        try:
            data.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise ValidationError("CSV file must be valid UTF-8 text.", code="INVALID_CSV") from exc
        if b"\x00" in data:
            raise ValidationError("CSV file contains binary null bytes.", code="INVALID_CSV")
        return "csv"

    raise ValidationError(
        f"Unsupported file format '{ext or content_type}'. Allowed: CSV, XLSX, PDF, JPEG, PNG.",
        code="UNSUPPORTED_FILE_FORMAT",
    )


def _parse_date(raw: str | None) -> datetime | None:
    if not raw:
        return None
    text = raw.strip()
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d", "%d-%b-%Y"):
        try:
            return datetime.strptime(text, fmt).replace(tzinfo=UTC)
        except ValueError:
            continue
    try:
        dt = datetime.fromisoformat(text)
        return dt if dt.tzinfo else dt.replace(tzinfo=UTC)
    except ValueError:
        return None


def _parse_decimal(raw: Any) -> Decimal | None:
    if raw is None:
        return None
    text = str(raw).strip().replace(",", "").replace("₹", "").replace("$", "")
    if not text:
        return None
    try:
        return Decimal(text)
    except InvalidOperation:
        return None


def _extract_upi_merchant(description: str) -> str | None:
    """Extract clean merchant label from Indian UPI narrations (e.g. UPI/DR/1234/ZOMATO/...)."""
    upper = description.strip().upper()
    if not upper.startswith("UPI"):
        return None
    parts = [p.strip() for p in description.split("/") if p.strip()]
    if len(parts) >= 4 and parts[1].upper() in {"DR", "CR", "P2M", "P2P"}:
        candidate = parts[3]
        if candidate and not candidate.isdigit():
            return candidate[:160]
    if len(parts) >= 3:
        for seg in parts[2:]:
            if seg and not seg.isdigit() and len(seg) >= 3 and "@" not in seg:
                return seg[:160]
    if "-" in description:
        segs = [s.strip() for s in description.split("-") if s.strip()]
        for seg in segs[1:]:
            if seg and not seg.isdigit() and len(seg) >= 3 and "@" not in seg:
                return seg[:160]
    return None


def _normalize_row_dict(
    row_index: int,
    row: dict[str, Any],
    default_currency: str,
) -> ExtractedRow:
    lowered = {str(k).strip().lower(): v for k, v in row.items() if k is not None}
    raw_evidence = json.dumps(lowered, default=str)[:2000]

    date_raw = (
        lowered.get("date")
        or lowered.get("tx_date")
        or lowered.get("txn date")
        or lowered.get("transaction date")
        or lowered.get("value dt")
        or lowered.get("value date")
    )
    occurred_at = _parse_date(str(date_raw) if date_raw is not None else None)

    desc_raw = (
        lowered.get("description")
        or lowered.get("narration")
        or lowered.get("particulars")
        or lowered.get("transaction remarks")
        or lowered.get("remarks")
        or lowered.get("memo")
        or ""
    )
    description = str(desc_raw).strip()[:500] or f"Imported row #{row_index}"
    merchant_raw = lowered.get("merchant") or lowered.get("payee")
    merchant = (
        str(merchant_raw).strip()[:160]
        if merchant_raw
        else _extract_upi_merchant(description)
    )

    ccy_raw = lowered.get("currency")
    currency = (
        str(ccy_raw).strip().upper()[:3]
        if ccy_raw and len(str(ccy_raw).strip()) == 3
        else default_currency
    )

    notes: list[str] = []
    tx_type = str(lowered.get("type") or lowered.get("tx_type") or "").strip().lower()
    amount: Decimal | None = None

    debit_raw = (
        lowered.get("debit")
        or lowered.get("withdrawal")
        or lowered.get("withdrawal amt.")
        or lowered.get("withdrawal amt")
        or lowered.get("debit amount")
    )
    credit_raw = (
        lowered.get("credit")
        or lowered.get("deposit")
        or lowered.get("deposit amt.")
        or lowered.get("deposit amt")
        or lowered.get("credit amount")
    )
    amt_raw = lowered.get("amount")

    if debit_raw is not None and str(debit_raw).strip():
        parsed = _parse_decimal(debit_raw)
        if parsed is not None and parsed > 0:
            amount = parsed
            tx_type = tx_type or "expense"
        else:
            notes.append(f"Invalid debit value: {debit_raw!r}")
    elif credit_raw is not None and str(credit_raw).strip():
        parsed = _parse_decimal(credit_raw)
        if parsed is not None and parsed > 0:
            amount = parsed
            tx_type = tx_type or "income"
        else:
            notes.append(f"Invalid credit value: {credit_raw!r}")
    elif amt_raw is not None and str(amt_raw).strip():
        parsed = _parse_decimal(amt_raw)
        if parsed is None:
            notes.append(f"Invalid amount value: {amt_raw!r}")
        elif parsed < 0:
            amount = abs(parsed)
            tx_type = tx_type or "expense"
        elif parsed > 0:
            amount = parsed
            tx_type = tx_type or "expense"
        else:
            notes.append("Zero amount row requires manual review.")
    else:
        notes.append("No amount/debit/credit column value found.")

    if tx_type not in {"expense", "income", "refund", "fee"}:
        tx_type = "expense"
    if occurred_at is None:
        notes.append("Missing or unrecognized date.")

    is_ambiguous = amount is None
    return ExtractedRow(
        row_index=row_index,
        raw_evidence=raw_evidence,
        tx_type=tx_type,
        occurred_at=occurred_at,
        amount=amount,
        currency=currency,
        description=description,
        merchant=merchant,
        confidence=Decimal("0.4000") if is_ambiguous else Decimal("0.9500"),
        review_status="ambiguous" if is_ambiguous else "pending",
        validation_notes="; ".join(notes) if notes else None,
    )


def extract_csv_rows(data: bytes, default_currency: str) -> list[ExtractedRow]:
    text = data.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text))
    rows: list[ExtractedRow] = []
    for idx, row in enumerate(reader, start=1):
        if not any(str(v or "").strip() for v in row.values()):
            continue
        rows.append(_normalize_row_dict(idx, dict(row), default_currency))
    return rows


def extract_xlsx_rows(data: bytes, default_currency: str) -> list[ExtractedRow]:
    wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        sheet = wb.active
        if sheet is None:
            return []
        iterator = sheet.iter_rows(values_only=True)
        headers_tuple = next(iterator, None)
        if headers_tuple is None:
            return []
        headers = [str(h or f"col_{i}").strip() for i, h in enumerate(headers_tuple)]
        rows: list[ExtractedRow] = []
        for idx, values in enumerate(iterator, start=1):
            if not any(v is not None and str(v).strip() for v in values):
                continue
            row_dict = {headers[i]: values[i] for i in range(min(len(headers), len(values)))}
            rows.append(_normalize_row_dict(idx, row_dict, default_currency))
        return rows
    finally:
        wb.close()


def extract_pdf_rows(data: bytes, default_currency: str) -> list[ExtractedRow]:
    reader = PdfReader(io.BytesIO(data))
    rows: list[ExtractedRow] = []
    idx = 0
    for page in reader.pages:
        text = page.extract_text() or ""
        for line in text.splitlines():
            cleaned = line.strip()
            if not cleaned:
                continue
            idx += 1
            rows.append(
                ExtractedRow(
                    row_index=idx,
                    raw_evidence=cleaned[:2000],
                    tx_type="expense",
                    occurred_at=None,
                    amount=None,
                    currency=default_currency,
                    description=cleaned[:500],
                    merchant=None,
                    confidence=Decimal("0.3000"),
                    review_status="ambiguous",
                    validation_notes="Unstructured PDF line — review & fill amount before import.",
                )
            )
    return rows


def extract_document_rows(
    file_format: str, data: bytes, default_currency: str
) -> list[ExtractedRow]:
    """Dispatch extraction by validated file format, preserving all untrusted evidence."""
    if file_format == "csv":
        return extract_csv_rows(data, default_currency)
    if file_format == "xlsx":
        return extract_xlsx_rows(data, default_currency)
    if file_format == "pdf":
        return extract_pdf_rows(data, default_currency)
    # Images (JPEG/PNG) are staged for OCR/AI extraction review in the UI.
    return [
        ExtractedRow(
            row_index=1,
            raw_evidence=f"[Binary {file_format.upper()} receipt image preserved]",
            tx_type="expense",
            occurred_at=None,
            amount=None,
            currency=default_currency,
            description=f"Receipt image ({file_format.upper()}) awaiting manual or AI extraction",
            merchant=None,
            confidence=Decimal("0.0000"),
            review_status="ambiguous",
            validation_notes="Image stored safely; enter amount/description to approve for import.",
        )
    ]
