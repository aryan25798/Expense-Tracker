"""Documents & statement intelligence REST API endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.core.storage import create_signed_document_url
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.documents.schemas import (
    DocumentDetailResponse,
    DocumentImportRequest,
    DocumentImportResponse,
    DocumentResponse,
    ExtractedItemResponse,
    ItemReviewUpdateRequest,
)
from app.domains.documents.service import (
    get_document_detail,
    import_approved_items,
    list_documents,
    review_extracted_item,
    upload_and_process_document,
)

router = APIRouter(prefix="/documents", tags=["documents"])


@router.post("/upload", response_model=DocumentDetailResponse, status_code=status.HTTP_201_CREATED)
async def upload(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    file: Annotated[UploadFile, File()],
    document_category: Annotated[str, Form()] = "bank_statement",
) -> DocumentDetailResponse:
    data = await file.read()
    return await upload_and_process_document(
        session,
        user_id=current_user.id,
        default_currency=current_user.base_currency,
        filename=file.filename or "upload.bin",
        content_type=file.content_type or "application/octet-stream",
        data=data,
        document_category=document_category,
    )


@router.get("", response_model=list[DocumentResponse])
async def list_all(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> list[DocumentResponse]:
    return await list_documents(session, user_id=current_user.id)


@router.get("/{document_id}", response_model=DocumentDetailResponse)
async def detail(
    document_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> DocumentDetailResponse:
    return await get_document_detail(session, user_id=current_user.id, document_id=document_id)


@router.get("/{document_id}/signed-url")
async def signed_url(
    document_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    expires_in: int = 300,
) -> dict[str, str | int | bool | None]:
    from sqlalchemy import select

    from app.core.errors import NotFoundError
    from app.domains.documents.models import DocumentRecord

    doc = (
        await session.execute(
            select(DocumentRecord).where(
                DocumentRecord.id == document_id,
                DocumentRecord.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if doc is None:
        raise NotFoundError("Document not found.")

    ttl = max(30, min(expires_in, 3600))
    url = await create_signed_document_url(doc.storage_key, expires_in_seconds=ttl)
    return {
        "document_id": str(doc.id),
        "storage_key": doc.storage_key,
        "signed_url": url,
        "expires_in_seconds": ttl,
        "available": url is not None,
    }


@router.patch(
    "/{document_id}/items/{item_id}",
    response_model=ExtractedItemResponse,
)
async def review_item(
    document_id: uuid.UUID,
    item_id: uuid.UUID,
    payload: ItemReviewUpdateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> ExtractedItemResponse:
    return await review_extracted_item(
        session,
        user_id=current_user.id,
        document_id=document_id,
        item_id=item_id,
        payload=payload,
    )


@router.post("/{document_id}/import", response_model=DocumentImportResponse)
async def import_items(
    document_id: uuid.UUID,
    payload: DocumentImportRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> DocumentImportResponse:
    return await import_approved_items(
        session,
        user_id=current_user.id,
        document_id=document_id,
        payload=payload,
    )
