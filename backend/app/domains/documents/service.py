"""Document ingestion service: upload, scan, extract, reconcile, review, and import."""

from __future__ import annotations

import hashlib
import uuid
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import ensure_utc
from app.core.errors import NotFoundError, ValidationError
from app.core.money import SCALE
from app.core.resources import (
    DOC_ACQUIRE_TIMEOUT_SECONDS,
    DOCUMENT_CONCURRENCY_SEMAPHORE,
    MAX_DOCUMENT_BYTES,
)
from app.core.storage import upload_private_document
from app.domains.audit.service import record_audit_log
from app.domains.documents.models import DocumentExtractedItem, DocumentRecord
from app.domains.documents.pipeline import (
    detect_and_validate_format,
    extract_document_rows,
    scan_bytes_for_threats,
)
from app.domains.documents.schemas import (
    DocumentDetailResponse,
    DocumentImportRequest,
    DocumentImportResponse,
    DocumentResponse,
    ExtractedItemResponse,
    ItemReviewUpdateRequest,
)
from app.domains.documents.vision import extract_receipt_via_byok_vision
from app.domains.transactions.models import Transaction, TransactionType
from app.domains.transactions.schemas import TransactionCreateRequest
from app.domains.transactions.service import create_transaction


def _to_doc_response(doc: DocumentRecord) -> DocumentResponse:
    return DocumentResponse(
        id=doc.id,
        filename=doc.filename,
        content_type=doc.content_type,
        file_format=doc.file_format,
        size_bytes=doc.size_bytes,
        sha256_hash=doc.sha256_hash,
        document_category=doc.document_category,
        malware_scan_status=doc.malware_scan_status,
        status=doc.status,
        extracted_row_count=doc.extracted_row_count,
        imported_row_count=doc.imported_row_count,
        reconciliation_summary=doc.reconciliation_summary or {},
        created_at=ensure_utc(doc.created_at),
    )


def _to_item_response(item: DocumentExtractedItem) -> ExtractedItemResponse:
    return ExtractedItemResponse(
        id=item.id,
        document_id=item.document_id,
        row_index=item.row_index,
        raw_evidence=item.raw_evidence,
        tx_type=item.tx_type,
        occurred_at=ensure_utc(item.occurred_at) if item.occurred_at else None,
        amount=f"{item.amount.quantize(SCALE):.4f}" if item.amount is not None else None,
        currency=item.currency,
        description=item.description,
        merchant=item.merchant,
        confidence=f"{item.confidence:.4f}",
        is_duplicate=item.is_duplicate,
        duplicate_of_transaction_id=item.duplicate_of_transaction_id,
        review_status=item.review_status,
        imported_transaction_id=item.imported_transaction_id,
        validation_notes=item.validation_notes,
    )


async def upload_and_process_document(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    default_currency: str,
    filename: str,
    content_type: str,
    data: bytes,
    document_category: str = "bank_statement",
) -> DocumentDetailResponse:
    """Validate, scan, extract, detect duplicates, and stage document items for review."""
    if len(data) > MAX_DOCUMENT_BYTES:
        raise ValidationError(
            f"Document exceeds maximum allowed size of {MAX_DOCUMENT_BYTES // (1024 * 1024)} MB.",
            code="DOCUMENT_TOO_LARGE",
        )

    is_clean, threat_reason = scan_bytes_for_threats(data)
    if not is_clean:
        await record_audit_log(
            session,
            user_id=user_id,
            action="document.malware_blocked",
            resource_type="document",
            details={"filename": filename, "reason": threat_reason},
        )
        await session.commit()
        raise ValidationError(
            f"Upload rejected by security scan: {threat_reason}",
            code="MALWARE_DETECTED",
        )

    file_format = detect_and_validate_format(filename, content_type, data)
    sha256_hash = hashlib.sha256(data).hexdigest()
    storage_key = f"users/{user_id}/documents/{sha256_hash}.{file_format}"
    storage_result = await upload_private_document(storage_key, data, content_type)

    import asyncio

    try:
        await asyncio.wait_for(
            DOCUMENT_CONCURRENCY_SEMAPHORE.acquire(),
            timeout=DOC_ACQUIRE_TIMEOUT_SECONDS,
        )
    except TimeoutError as exc:
        raise ValidationError(
            "Document processing queue is busy. Please retry shortly.",
            code="DOCUMENT_QUEUE_BUSY",
        ) from exc

    try:
        extracted_rows = extract_document_rows(file_format, data, default_currency)
    finally:
        DOCUMENT_CONCURRENCY_SEMAPHORE.release()

    # Best-effort BYOK Vision/OCR for image receipts (falls back cleanly when unconfigured).
    if file_format in {"png", "jpeg"}:
        vision_rows = await extract_receipt_via_byok_vision(
            session,
            user_id=user_id,
            file_format=file_format,
            content_type=content_type,
            data=data,
            default_currency=default_currency,
        )
        if vision_rows:
            extracted_rows = vision_rows

    # Targeted column projection matching only candidate amounts in uploaded rows.
    # Avoids loading a user's entire historical transaction table into RAM.
    candidate_amounts = sorted(
        {row.amount.quantize(SCALE) for row in extracted_rows if row.amount is not None}
    )
    existing_index: dict[tuple[Decimal, str, str], uuid.UUID] = {}
    batch_size = 500
    for i in range(0, len(candidate_amounts), batch_size):
        chunk = candidate_amounts[i : i + batch_size]
        rows = (
            await session.execute(
                select(
                    Transaction.id,
                    Transaction.amount,
                    Transaction.currency,
                    Transaction.description,
                ).where(
                    Transaction.user_id == user_id,
                    Transaction.amount.in_(chunk),
                )
            )
        ).all()
        for tx_id, tx_amount, tx_currency, tx_description in rows:
            key = (
                tx_amount.quantize(SCALE),
                tx_currency.upper(),
                tx_description.strip().lower(),
            )
            existing_index.setdefault(key, tx_id)

    doc = DocumentRecord(
        user_id=user_id,
        filename=filename[:255],
        content_type=content_type[:120],
        file_format=file_format,
        size_bytes=len(data),
        sha256_hash=sha256_hash,
        storage_key=storage_key,
        document_category=document_category[:40],
        malware_scan_status="clean",
        status="extracted",
        extracted_row_count=len(extracted_rows),
        imported_row_count=0,
        reconciliation_summary={"storage": storage_result},
    )
    session.add(doc)
    await session.flush()

    total_expenses = Decimal("0.0000")
    total_income = Decimal("0.0000")
    duplicate_count = 0
    ambiguous_count = 0
    staged_items: list[DocumentExtractedItem] = []

    for row in extracted_rows:
        dup_tx_id: uuid.UUID | None = None
        if row.amount is not None:
            key = (
                row.amount.quantize(SCALE),
                row.currency.upper(),
                row.description.strip().lower(),
            )
            dup_tx_id = existing_index.get(key)
            if row.tx_type == "income":
                total_income += row.amount
            else:
                total_expenses += row.amount
        if dup_tx_id is not None:
            duplicate_count += 1
        if row.review_status == "ambiguous":
            ambiguous_count += 1

        item = DocumentExtractedItem(
            user_id=user_id,
            document_id=doc.id,
            row_index=row.row_index,
            raw_evidence=row.raw_evidence,
            tx_type=row.tx_type,
            occurred_at=row.occurred_at,
            amount=row.amount.quantize(SCALE) if row.amount is not None else None,
            currency=row.currency,
            description=row.description,
            merchant=row.merchant,
            confidence=row.confidence,
            is_duplicate=(dup_tx_id is not None),
            duplicate_of_transaction_id=dup_tx_id,
            review_status=row.review_status,
            validation_notes=row.validation_notes,
        )
        session.add(item)
        staged_items.append(item)

    doc.reconciliation_summary = {
        "total_expenses": f"{total_expenses.quantize(SCALE):.4f}",
        "total_income": f"{total_income.quantize(SCALE):.4f}",
        "duplicate_count": duplicate_count,
        "ambiguous_count": ambiguous_count,
    }

    await record_audit_log(
        session,
        user_id=user_id,
        action="document.upload",
        resource_type="document",
        resource_id=doc.id,
        details={
            "filename": doc.filename,
            "file_format": file_format,
            "extracted_rows": len(extracted_rows),
            "duplicates": duplicate_count,
        },
    )
    await session.commit()
    await session.refresh(doc)
    for item in staged_items:
        await session.refresh(item)

    return DocumentDetailResponse(
        document=_to_doc_response(doc),
        items=[_to_item_response(i) for i in staged_items],
    )


async def attach_receipt_to_transaction(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    transaction_id: uuid.UUID,
    filename: str,
    content_type: str,
    data: bytes,
) -> DocumentResponse:
    """Validate, scan, store, and link a receipt image/PDF to an owned transaction."""
    tx = (
        await session.execute(
            select(Transaction).where(
                Transaction.id == transaction_id,
                Transaction.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if tx is None:
        raise NotFoundError("Transaction not found.", code="TRANSACTION_NOT_FOUND")

    if len(data) > MAX_DOCUMENT_BYTES:
        raise ValidationError(
            f"Receipt exceeds maximum allowed size of {MAX_DOCUMENT_BYTES // (1024 * 1024)} MB.",
            code="DOCUMENT_TOO_LARGE",
        )

    is_clean, threat_reason = scan_bytes_for_threats(data)
    if not is_clean:
        raise ValidationError(
            f"Upload rejected by security scan: {threat_reason}",
            code="MALWARE_DETECTED",
        )

    file_format = detect_and_validate_format(filename, content_type, data)
    if file_format not in {"png", "jpeg", "pdf"}:
        raise ValidationError(
            "Receipts must be PNG, JPEG, or PDF files.",
            code="UNSUPPORTED_RECEIPT_FORMAT",
        )

    sha256_hash = hashlib.sha256(data).hexdigest()
    storage_key = f"users/{user_id}/receipts/{transaction_id}/{sha256_hash}.{file_format}"
    storage_result = await upload_private_document(storage_key, data, content_type)

    doc = DocumentRecord(
        user_id=user_id,
        filename=filename[:255],
        content_type=content_type[:120],
        file_format=file_format,
        size_bytes=len(data),
        sha256_hash=sha256_hash,
        storage_key=storage_key,
        document_category="receipt",
        malware_scan_status="clean",
        status="attached",
        extracted_row_count=0,
        imported_row_count=0,
        reconciliation_summary={
            "linked_transaction_id": str(transaction_id),
            "storage": storage_result,
        },
    )
    session.add(doc)
    await session.flush()

    await record_audit_log(
        session,
        user_id=user_id,
        action="transaction.receipt_attach",
        resource_type="document",
        resource_id=doc.id,
        details={"transaction_id": str(transaction_id), "filename": doc.filename},
    )
    await session.commit()
    await session.refresh(doc)
    return _to_doc_response(doc)


async def list_transaction_receipts(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    transaction_id: uuid.UUID,
) -> list[DocumentResponse]:
    """List receipt documents attached to a specific user-owned transaction."""
    tx = (
        await session.execute(
            select(Transaction.id).where(
                Transaction.id == transaction_id,
                Transaction.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if tx is None:
        raise NotFoundError("Transaction not found.", code="TRANSACTION_NOT_FOUND")

    docs = list(
        (
            await session.execute(
                select(DocumentRecord)
                .where(
                    DocumentRecord.user_id == user_id,
                    DocumentRecord.document_category == "receipt",
                )
                .order_by(DocumentRecord.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    tx_id_str = str(transaction_id)
    return [
        _to_doc_response(d)
        for d in docs
        if (d.reconciliation_summary or {}).get("linked_transaction_id") == tx_id_str
    ]


async def list_documents(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> list[DocumentResponse]:
    docs = list(
        (
            await session.execute(
                select(DocumentRecord)
                .where(DocumentRecord.user_id == user_id)
                .order_by(DocumentRecord.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [_to_doc_response(d) for d in docs]


async def get_document_detail(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    document_id: uuid.UUID,
) -> DocumentDetailResponse:
    doc = (
        await session.execute(
            select(DocumentRecord).where(
                DocumentRecord.id == document_id,
                DocumentRecord.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if doc is None:
        raise NotFoundError("Document not found.", code="DOCUMENT_NOT_FOUND")

    items = list(
        (
            await session.execute(
                select(DocumentExtractedItem)
                .where(
                    DocumentExtractedItem.document_id == doc.id,
                    DocumentExtractedItem.user_id == user_id,
                )
                .order_by(DocumentExtractedItem.row_index.asc())
            )
        )
        .scalars()
        .all()
    )
    return DocumentDetailResponse(
        document=_to_doc_response(doc),
        items=[_to_item_response(i) for i in items],
    )


async def review_extracted_item(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    document_id: uuid.UUID,
    item_id: uuid.UUID,
    payload: ItemReviewUpdateRequest,
) -> ExtractedItemResponse:
    item = (
        await session.execute(
            select(DocumentExtractedItem).where(
                DocumentExtractedItem.id == item_id,
                DocumentExtractedItem.document_id == document_id,
                DocumentExtractedItem.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if item is None:
        raise NotFoundError("Extracted item not found.", code="EXTRACTED_ITEM_NOT_FOUND")
    if item.review_status == "imported":
        raise ValidationError(
            "Imported items cannot be modified.", code="ITEM_ALREADY_IMPORTED"
        )

    if payload.tx_type is not None:
        item.tx_type = payload.tx_type
    if payload.amount is not None:
        item.amount = payload.amount.quantize(SCALE)
    if payload.description is not None:
        item.description = payload.description.strip()
    if payload.merchant is not None:
        item.merchant = payload.merchant.strip() or None
    if payload.occurred_at is not None:
        item.occurred_at = ensure_utc(payload.occurred_at)

    if payload.review_status == "approved" and (item.amount is None or item.amount <= 0):
        raise ValidationError(
            "Provide a positive amount before approving an extracted item.",
            code="AMOUNT_REQUIRED_FOR_APPROVAL",
        )
    item.review_status = payload.review_status

    await session.commit()
    await session.refresh(item)
    return _to_item_response(item)


async def import_approved_items(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    document_id: uuid.UUID,
    payload: DocumentImportRequest,
) -> DocumentImportResponse:
    doc = (
        await session.execute(
            select(DocumentRecord).where(
                DocumentRecord.id == document_id,
                DocumentRecord.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if doc is None:
        raise NotFoundError("Document not found.", code="DOCUMENT_NOT_FOUND")

    items = list(
        (
            await session.execute(
                select(DocumentExtractedItem)
                .where(
                    DocumentExtractedItem.document_id == doc.id,
                    DocumentExtractedItem.user_id == user_id,
                )
                .order_by(DocumentExtractedItem.row_index.asc())
            )
        )
        .scalars()
        .all()
    )

    imported_count = 0
    skipped_count = 0
    for item in items:
        if item.review_status != "approved" or item.amount is None or item.amount <= 0:
            skipped_count += 1
            continue

        if item.tx_type == "income":
            tx_type = TransactionType.INCOME
            src_id = payload.income_account_id
            dst_id = payload.asset_account_id
        elif item.tx_type == "refund":
            tx_type = TransactionType.REFUND
            src_id = payload.expense_account_id
            dst_id = payload.asset_account_id
        else:
            tx_type = TransactionType.EXPENSE
            src_id = payload.asset_account_id
            dst_id = payload.expense_account_id

        tx = await create_transaction(
            session,
            user_id=user_id,
            payload=TransactionCreateRequest(
                tx_type=tx_type,
                amount=item.amount,
                currency=item.currency,
                source_account_id=src_id,
                destination_account_id=dst_id,
                description=item.description,
                merchant=item.merchant,
                occurred_at=item.occurred_at,
            ),
            idempotency_key=f"doc-{doc.id}-item-{item.id}",
        )
        item.review_status = "imported"
        item.imported_transaction_id = tx.id
        imported_count += 1

    doc.imported_row_count += imported_count
    if imported_count > 0:
        doc.status = "imported"

    await record_audit_log(
        session,
        user_id=user_id,
        action="document.import",
        resource_type="document",
        resource_id=doc.id,
        details={"imported_count": imported_count, "skipped_count": skipped_count},
    )
    await session.commit()
    return DocumentImportResponse(
        document_id=doc.id,
        imported_count=imported_count,
        skipped_count=skipped_count,
        status=doc.status,
    )
