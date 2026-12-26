"""Governance service: user-scoped audit trail and sanitized full data export."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import ensure_utc
from app.domains.accounts.service import list_accounts
from app.domains.audit.models import AuditLog
from app.domains.audit.service import record_audit_log
from app.domains.auth.models import User
from app.domains.auth.schemas import UserResponse
from app.domains.bills.service import list_bills
from app.domains.budgets.service import list_budgets
from app.domains.credit_cards.service import list_credit_cards
from app.domains.governance.schemas import AuditLogResponse, PersonalDataExportResponse
from app.domains.insurance.service import list_policies
from app.domains.investments.service import list_holdings
from app.domains.loans.service import list_loans
from app.domains.net_worth.service import compute_current_net_worth
from app.domains.subscriptions.service import list_subscriptions
from app.domains.tax.service import list_tax_records
from app.domains.transactions.service import list_transactions


async def list_user_audit_logs(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    limit: int = 50,
) -> list[AuditLogResponse]:
    page = max(1, min(limit, 100))
    rows = list(
        (
            await session.execute(
                select(AuditLog)
                .where(AuditLog.user_id == user_id)
                .order_by(AuditLog.created_at.desc())
                .limit(page)
            )
        )
        .scalars()
        .all()
    )
    return [
        AuditLogResponse(
            id=r.id,
            correlation_id=r.correlation_id,
            action=r.action,
            resource_type=r.resource_type,
            resource_id=r.resource_id,
            details=r.details or {},
            created_at=ensure_utc(r.created_at),
        )
        for r in rows
    ]


async def export_user_data(
    session: AsyncSession,
    *,
    user: User,
) -> PersonalDataExportResponse:
    """Export all user financial data while strictly excluding secrets & ciphertexts."""
    user_profile = UserResponse.model_validate(user).model_dump(mode="json")
    accounts = (await list_accounts(session, user_id=user.id, include_inactive=True)).model_dump(
        mode="json"
    )["accounts"]
    transactions = (await list_transactions(session, user_id=user.id, limit=100)).model_dump(
        mode="json"
    )["items"]
    credit_cards = (await list_credit_cards(session, user_id=user.id)).model_dump(mode="json")
    subscriptions = (await list_subscriptions(session, user_id=user.id)).model_dump(mode="json")
    budgets = (await list_budgets(session, user_id=user.id)).model_dump(mode="json")
    bills = (await list_bills(session, user_id=user.id)).model_dump(mode="json")
    investments = (await list_holdings(session, user_id=user.id)).model_dump(mode="json")
    loans = (await list_loans(session, user_id=user.id)).model_dump(mode="json")
    net_worth = (
        await compute_current_net_worth(session, user_id=user.id, currency=user.base_currency)
    ).model_dump(mode="json")
    insurance = (await list_policies(session, user_id=user.id)).model_dump(mode="json")
    tax_records = [
        r.model_dump(mode="json") for r in await list_tax_records(session, user_id=user.id)
    ]

    await record_audit_log(
        session,
        user_id=user.id,
        action="governance.data_export",
        resource_type="user",
        resource_id=user.id,
        details={"account_count": len(accounts), "transaction_count": len(transactions)},
    )
    await session.commit()

    return PersonalDataExportResponse(
        exported_at=datetime.now(UTC),
        user=user_profile,
        accounts=accounts,
        transactions=transactions,
        credit_cards=credit_cards,
        subscriptions=subscriptions,
        budgets=budgets,
        bills=bills,
        investments=investments,
        loans=loans,
        net_worth=net_worth,
        insurance=insurance,
        tax_records=tax_records,
    )
