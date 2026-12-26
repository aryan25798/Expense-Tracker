"""Global cross-domain authorized Universal Search v2 across 14 modules."""

from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import ensure_utc, get_db_session
from app.core.errors import ValidationError
from app.core.money import SCALE
from app.core.pagination import decode_cursor, encode_cursor
from app.domains.accounts.models import FinancialAccount
from app.domains.agents.models import AIConversation
from app.domains.auth.dependencies import get_current_user
from app.domains.auth.models import User
from app.domains.bills.models import Bill
from app.domains.credit_cards.models import CreditCard, CreditCardStatement
from app.domains.documents.models import DocumentRecord
from app.domains.goals.models import FinancialGoal
from app.domains.insurance.models import InsurancePolicy
from app.domains.investments.models import InvestmentHolding
from app.domains.loans.models import Loan
from app.domains.notifications.models import Notification
from app.domains.subscriptions.models import Subscription
from app.domains.tax.models import TaxRecord
from app.domains.transactions.models import Transaction

router = APIRouter(prefix="/search", tags=["search"])


class SearchResultItem(BaseModel):
    id: str
    title: str
    subtitle: str
    amount: str | None = None
    currency: str | None = None
    occurred_at: str | None = None
    target_tab: str


class SearchResultGroup(BaseModel):
    type: str
    label: str
    items: list[SearchResultItem]
    next_cursor: str | None = None
    has_more: bool = False


class GlobalSearchResponse(BaseModel):
    query: str
    groups: list[SearchResultGroup]


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@router.get("", response_model=GlobalSearchResponse)
async def global_search(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
    q: Annotated[str | None, Query(max_length=100)] = None,
    module: Annotated[str | None, Query(max_length=40)] = None,
    tx_type: Annotated[str | None, Query(max_length=32)] = None,
    status_filter: Annotated[str | None, Query(alias="status", max_length=24)] = None,
    currency: Annotated[str | None, Query(min_length=3, max_length=3)] = None,
    date_from: Annotated[date | None, Query()] = None,
    date_to: Annotated[date | None, Query()] = None,
    min_amount: Annotated[Decimal | None, Query(ge=0)] = None,
    max_amount: Annotated[Decimal | None, Query(ge=0)] = None,
    cursor: Annotated[str | None, Query()] = None,
    limit_per_group: Annotated[int, Query(ge=1, le=25)] = 5,
) -> GlobalSearchResponse:
    cleaned = (q or "").strip()
    has_filters = any(
        x is not None
        for x in (
            module,
            tx_type,
            status_filter,
            currency,
            date_from,
            date_to,
            min_amount,
            max_amount,
        )
    )
    if len(cleaned) < 2 and not has_filters:
        raise ValidationError(
            "Provide a search query of at least 2 characters or at least one filter.",
            code="SEARCH_QUERY_TOO_SHORT",
        )

    pattern = f"%{_escape_like(cleaned)}%" if cleaned else None
    uid = current_user.id
    norm_ccy = currency.upper() if currency else None
    groups: list[SearchResultGroup] = []

    def _want(group_type: str) -> bool:
        return module is None or module == group_type

    # 1. Transactions (supports full structured filtering + keyset pagination)
    if _want("transactions"):
        stmt = select(Transaction).where(Transaction.user_id == uid)
        if pattern:
            stmt = stmt.where(
                or_(
                    Transaction.description.ilike(pattern, escape="\\"),
                    Transaction.merchant.ilike(pattern, escape="\\"),
                )
            )
        if tx_type:
            stmt = stmt.where(Transaction.tx_type == tx_type)
        if status_filter:
            stmt = stmt.where(Transaction.status == status_filter)
        if norm_ccy:
            stmt = stmt.where(Transaction.currency == norm_ccy)
        if date_from:
            from_dt = datetime(date_from.year, date_from.month, date_from.day, tzinfo=UTC)
            stmt = stmt.where(Transaction.occurred_at >= from_dt)
        if date_to:
            stmt = stmt.where(
                Transaction.occurred_at
                <= datetime(date_to.year, date_to.month, date_to.day, 23, 59, 59, tzinfo=UTC)
            )
        if min_amount is not None:
            stmt = stmt.where(Transaction.amount >= min_amount)
        if max_amount is not None:
            stmt = stmt.where(Transaction.amount <= max_amount)
        if cursor:
            cur_ts, cur_id = decode_cursor(cursor)
            stmt = stmt.where(
                or_(
                    Transaction.occurred_at < cur_ts,
                    and_(Transaction.occurred_at == cur_ts, Transaction.id < cur_id),
                )
            )

        rows = list(
            (
                await session.execute(
                    stmt.order_by(Transaction.occurred_at.desc(), Transaction.id.desc()).limit(
                        limit_per_group + 1
                    )
                )
            )
            .scalars()
            .all()
        )
        has_more = len(rows) > limit_per_group
        page_rows = rows[:limit_per_group]
        next_cur = (
            encode_cursor(ensure_utc(page_rows[-1].occurred_at), page_rows[-1].id)
            if has_more and page_rows
            else None
        )
        if page_rows:
            groups.append(
                SearchResultGroup(
                    type="transactions",
                    label="Transactions",
                    has_more=has_more,
                    next_cursor=next_cur,
                    items=[
                        SearchResultItem(
                            id=str(t.id),
                            title=t.description,
                            subtitle=t.merchant or t.tx_type.replace("_", " "),
                            amount=f"{t.amount.quantize(SCALE):.4f}",
                            currency=t.currency,
                            occurred_at=ensure_utc(t.occurred_at).isoformat(),
                            target_tab="transactions",
                        )
                        for t in page_rows
                    ],
                )
            )

    # 2. Accounts
    if _want("accounts") and pattern:
        acc_stmt = select(FinancialAccount).where(
            FinancialAccount.user_id == uid,
            or_(
                FinancialAccount.name.ilike(pattern, escape="\\"),
                FinancialAccount.institution.ilike(pattern, escape="\\"),
            ),
        )
        if norm_ccy:
            acc_stmt = acc_stmt.where(FinancialAccount.currency == norm_ccy)
        acc_rows = (await session.execute(acc_stmt.limit(limit_per_group))).scalars().all()
        if acc_rows:
            groups.append(
                SearchResultGroup(
                    type="accounts",
                    label="Accounts",
                    items=[
                        SearchResultItem(
                            id=str(a.id),
                            title=a.name,
                            subtitle=f"{a.account_type} · {a.subtype}",
                            currency=a.currency,
                            target_tab="accounts",
                        )
                        for a in acc_rows
                    ],
                )
            )

    # 3. Credit Cards
    if _want("credit_cards") and pattern:
        card_rows = (
            await session.execute(
                select(CreditCard)
                .where(
                    CreditCard.user_id == uid,
                    or_(
                        CreditCard.card_name.ilike(pattern, escape="\\"),
                        CreditCard.issuer.ilike(pattern, escape="\\"),
                        CreditCard.last4.ilike(pattern, escape="\\"),
                    ),
                )
                .limit(limit_per_group)
            )
        ).scalars().all()
        if card_rows:
            groups.append(
                SearchResultGroup(
                    type="credit_cards",
                    label="Credit Cards",
                    items=[
                        SearchResultItem(
                            id=str(c.id),
                            title=c.card_name,
                            subtitle=f"{c.issuer} · •••• {c.last4}",
                            amount=f"{c.credit_limit.quantize(SCALE):.4f}",
                            currency=c.currency,
                            target_tab="cards",
                        )
                        for c in card_rows
                    ],
                )
            )

    # 4. Card Statements
    if _want("card_statements") and not pattern and status_filter:
        stmt_rows = (
            await session.execute(
                select(CreditCardStatement)
                .where(
                    CreditCardStatement.user_id == uid,
                    CreditCardStatement.status == status_filter,
                )
                .order_by(CreditCardStatement.due_date.desc())
                .limit(limit_per_group)
            )
        ).scalars().all()
        if stmt_rows:
            groups.append(
                SearchResultGroup(
                    type="card_statements",
                    label="Card Statements",
                    items=[
                        SearchResultItem(
                            id=str(s.id),
                            title=f"Statement {s.period_start} → {s.period_end}",
                            subtitle=f"Due {s.due_date} · {s.status}",
                            amount=f"{s.statement_balance.quantize(SCALE):.4f}",
                            target_tab="cards",
                        )
                        for s in stmt_rows
                    ],
                )
            )

    # 5. Subscriptions
    if _want("subscriptions") and pattern:
        sub_rows = (
            await session.execute(
                select(Subscription)
                .where(
                    Subscription.user_id == uid,
                    or_(
                        Subscription.provider.ilike(pattern, escape="\\"),
                        Subscription.plan_name.ilike(pattern, escape="\\"),
                    ),
                )
                .limit(limit_per_group)
            )
        ).scalars().all()
        if sub_rows:
            groups.append(
                SearchResultGroup(
                    type="subscriptions",
                    label="Subscriptions",
                    items=[
                        SearchResultItem(
                            id=str(s.id),
                            title=s.provider,
                            subtitle=f"{s.billing_cycle} · next {s.next_renewal_date}",
                            amount=f"{s.amount.quantize(SCALE):.4f}",
                            currency=s.currency,
                            target_tab="subscriptions",
                        )
                        for s in sub_rows
                    ],
                )
            )

    # 6. Bills & EMIs
    if _want("bills"):
        bill_stmt = select(Bill).where(Bill.user_id == uid)
        if pattern:
            bill_stmt = bill_stmt.where(Bill.title.ilike(pattern, escape="\\"))
        if status_filter:
            bill_stmt = bill_stmt.where(Bill.status == status_filter)
        if min_amount is not None:
            bill_stmt = bill_stmt.where(Bill.amount >= min_amount)
        if max_amount is not None:
            bill_stmt = bill_stmt.where(Bill.amount <= max_amount)
        want_bills = (
            bool(pattern)
            or status_filter is not None
            or min_amount is not None
            or max_amount is not None
            or module == "bills"
        )
        if want_bills:
            bill_rows = (await session.execute(bill_stmt.limit(limit_per_group))).scalars().all()
            if bill_rows:
                groups.append(
                    SearchResultGroup(
                        type="bills",
                        label="Bills & EMIs",
                        items=[
                            SearchResultItem(
                                id=str(b.id),
                                title=b.title,
                                subtitle=f"Due {b.due_date} · {b.status}",
                                amount=f"{b.amount.quantize(SCALE):.4f}",
                                currency=b.currency,
                                target_tab="bills",
                            )
                            for b in bill_rows
                        ],
                    )
                )

    # 7. Loans
    if _want("loans") and pattern:
        loan_rows = (
            await session.execute(
                select(Loan)
                .where(
                    Loan.user_id == uid,
                    or_(
                        Loan.loan_name.ilike(pattern, escape="\\"),
                        Loan.lender.ilike(pattern, escape="\\"),
                    ),
                )
                .limit(limit_per_group)
            )
        ).scalars().all()
        if loan_rows:
            groups.append(
                SearchResultGroup(
                    type="loans",
                    label="Loans",
                    items=[
                        SearchResultItem(
                            id=str(ln.id),
                            title=ln.loan_name,
                            subtitle=f"{ln.lender} · {ln.status}",
                            amount=f"{ln.outstanding_principal.quantize(SCALE):.4f}",
                            currency=ln.currency,
                            target_tab="loans",
                        )
                        for ln in loan_rows
                    ],
                )
            )

    # 8. Investments
    if _want("investments") and pattern:
        inv_rows = (
            await session.execute(
                select(InvestmentHolding)
                .where(
                    InvestmentHolding.user_id == uid,
                    or_(
                        InvestmentHolding.name.ilike(pattern, escape="\\"),
                        InvestmentHolding.symbol.ilike(pattern, escape="\\"),
                    ),
                )
                .limit(limit_per_group)
            )
        ).scalars().all()
        if inv_rows:
            groups.append(
                SearchResultGroup(
                    type="investments",
                    label="Investments",
                    items=[
                        SearchResultItem(
                            id=str(h.id),
                            title=h.name,
                            subtitle=h.symbol or h.asset_class.replace("_", " "),
                            amount=f"{(h.quantity * h.current_price).quantize(SCALE):.4f}",
                            currency=h.currency,
                            target_tab="investments",
                        )
                        for h in inv_rows
                    ],
                )
            )

    # 9. Goals
    if _want("goals") and pattern:
        goal_rows = (
            await session.execute(
                select(FinancialGoal)
                .where(FinancialGoal.user_id == uid, FinancialGoal.name.ilike(pattern, escape="\\"))
                .limit(limit_per_group)
            )
        ).scalars().all()
        if goal_rows:
            groups.append(
                SearchResultGroup(
                    type="goals",
                    label="Goals",
                    items=[
                        SearchResultItem(
                            id=str(g.id),
                            title=g.name,
                            subtitle=f"{g.goal_type.replace('_', ' ')} · {g.status}",
                            amount=f"{g.target_amount.quantize(SCALE):.4f}",
                            currency=g.currency,
                            target_tab="goals",
                        )
                        for g in goal_rows
                    ],
                )
            )

    # 10. Insurance Policies
    if _want("insurance") and pattern:
        pol_rows = (
            await session.execute(
                select(InsurancePolicy)
                .where(
                    InsurancePolicy.user_id == uid,
                    or_(
                        InsurancePolicy.policy_name.ilike(pattern, escape="\\"),
                        InsurancePolicy.insurer.ilike(pattern, escape="\\"),
                    ),
                )
                .limit(limit_per_group)
            )
        ).scalars().all()
        if pol_rows:
            groups.append(
                SearchResultGroup(
                    type="insurance",
                    label="Insurance",
                    items=[
                        SearchResultItem(
                            id=str(p.id),
                            title=p.policy_name,
                            subtitle=f"{p.insurer} · renews {p.renewal_date}",
                            amount=f"{p.sum_assured.quantize(SCALE):.4f}",
                            currency=p.currency,
                            target_tab="insurance",
                        )
                        for p in pol_rows
                    ],
                )
            )

    # 11. Tax Records
    if _want("tax") and pattern:
        tax_rows = (
            await session.execute(
                select(TaxRecord)
                .where(
                    TaxRecord.user_id == uid,
                    or_(
                        TaxRecord.title.ilike(pattern, escape="\\"),
                        TaxRecord.section.ilike(pattern, escape="\\"),
                    ),
                )
                .limit(limit_per_group)
            )
        ).scalars().all()
        if tax_rows:
            groups.append(
                SearchResultGroup(
                    type="tax",
                    label="Tax Records",
                    items=[
                        SearchResultItem(
                            id=str(tx.id),
                            title=tx.title,
                            subtitle=f"{tx.financial_year} · {tx.section or tx.record_type}",
                            amount=f"{tx.amount.quantize(SCALE):.4f}",
                            currency=tx.currency,
                            target_tab="tax",
                        )
                        for tx in tax_rows
                    ],
                )
            )

    # 12. Documents
    if _want("documents") and pattern:
        doc_rows = (
            await session.execute(
                select(DocumentRecord)
                .where(
                    DocumentRecord.user_id == uid,
                    DocumentRecord.filename.ilike(pattern, escape="\\"),
                )
                .limit(limit_per_group)
            )
        ).scalars().all()
        if doc_rows:
            groups.append(
                SearchResultGroup(
                    type="documents",
                    label="Documents",
                    items=[
                        SearchResultItem(
                            id=str(d.id),
                            title=d.filename,
                            subtitle=f"{d.file_format.upper()} · {d.status}",
                            target_tab="documents",
                        )
                        for d in doc_rows
                    ],
                )
            )

    # 13. AI Conversations
    if _want("conversations") and pattern:
        conv_rows = (
            await session.execute(
                select(AIConversation)
                .where(
                    AIConversation.user_id == uid,
                    AIConversation.title.ilike(pattern, escape="\\"),
                )
                .order_by(AIConversation.updated_at.desc())
                .limit(limit_per_group)
            )
        ).scalars().all()
        if conv_rows:
            groups.append(
                SearchResultGroup(
                    type="conversations",
                    label="Conversations",
                    items=[
                        SearchResultItem(
                            id=str(cv.id),
                            title=cv.title,
                            subtitle="AI Copilot conversation",
                            target_tab="assistant",
                        )
                        for cv in conv_rows
                    ],
                )
            )

    # 14. Notifications
    if _want("notifications") and pattern:
        notif_rows = (
            await session.execute(
                select(Notification)
                .where(
                    Notification.user_id == uid,
                    or_(
                        Notification.title.ilike(pattern, escape="\\"),
                        Notification.message.ilike(pattern, escape="\\"),
                    ),
                )
                .order_by(Notification.created_at.desc())
                .limit(limit_per_group)
            )
        ).scalars().all()
        if notif_rows:
            groups.append(
                SearchResultGroup(
                    type="notifications",
                    label="Notifications",
                    items=[
                        SearchResultItem(
                            id=str(n.id),
                            title=n.title,
                            subtitle=(
                                f"{n.category.replace('_', ' ')} · "
                                f"{'read' if n.is_read else 'unread'}"
                            ),
                            target_tab="analytics",
                        )
                        for n in notif_rows
                    ],
                )
            )

    return GlobalSearchResponse(query=cleaned, groups=groups)
