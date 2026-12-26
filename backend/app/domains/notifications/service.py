"""Deduplicated financial reminder generation and notification management service."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import ensure_utc
from app.core.errors import NotFoundError
from app.core.pagination import DEFAULT_PAGE_SIZE, decode_cursor, encode_cursor
from app.domains.bills.service import list_bills
from app.domains.budgets.service import list_budgets
from app.domains.credit_cards.service import list_credit_cards
from app.domains.insurance.service import list_policies
from app.domains.notifications.models import Notification
from app.domains.notifications.schemas import (
    GenerateRemindersResponse,
    NotificationResponse,
    NotificationsListResponse,
)
from app.domains.preferences.service import get_user_preferences

_DEEP_LINKS = {
    "bill": "/?tab=bills",
    "budget": "/?tab=budgets",
    "credit_card": "/?tab=cards",
    "insurance": "/?tab=insurance",
    "subscription": "/?tab=subscriptions",
    "goal": "/?tab=goals",
    "system": "/?tab=analytics",
}


def _to_resp(n: Notification) -> NotificationResponse:
    return NotificationResponse(
        id=n.id,
        category=n.category,
        severity=n.severity,
        title=n.title,
        message=n.message,
        is_read=n.is_read,
        read_at=ensure_utc(n.read_at) if n.read_at else None,
        created_at=ensure_utc(n.created_at),
        deep_link=_DEEP_LINKS.get(n.category, "/?tab=analytics"),
    )


async def list_notifications(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    limit: int = DEFAULT_PAGE_SIZE,
    cursor: str | None = None,
    category: str | None = None,
    unread_only: bool = False,
) -> NotificationsListResponse:
    from sqlalchemy import and_, func, or_

    stmt = select(Notification).where(Notification.user_id == user_id)
    if category:
        stmt = stmt.where(Notification.category == category)
    if unread_only:
        stmt = stmt.where(Notification.is_read.is_(False))
    if cursor:
        cur_ts, cur_id = decode_cursor(cursor)
        stmt = stmt.where(
            or_(
                Notification.created_at < cur_ts,
                and_(Notification.created_at == cur_ts, Notification.id < cur_id),
            )
        )

    rows = list(
        (
            await session.execute(
                stmt.order_by(Notification.created_at.desc(), Notification.id.desc()).limit(
                    limit + 1
                )
            )
        )
        .scalars()
        .all()
    )
    has_more = len(rows) > limit
    page_rows = rows[:limit]
    next_cursor = (
        encode_cursor(ensure_utc(page_rows[-1].created_at), page_rows[-1].id)
        if has_more and page_rows
        else None
    )
    unread = int(
        (
            await session.execute(
                select(func.count())
                .select_from(Notification)
                .where(Notification.user_id == user_id, Notification.is_read.is_(False))
            )
        ).scalar_one()
    )
    return NotificationsListResponse(
        notifications=[_to_resp(n) for n in page_rows],
        unread_count=unread,
        next_cursor=next_cursor,
        has_more=has_more,
    )


async def _upsert_notification(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    dedup_key: str,
    category: str,
    severity: str,
    title: str,
    message: str,
) -> bool:
    existing = (
        await session.execute(
            select(Notification).where(
                Notification.user_id == user_id,
                Notification.dedup_key == dedup_key,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        return False
    session.add(
        Notification(
            user_id=user_id,
            category=category,
            severity=severity,
            title=title[:160],
            message=message[:500],
            dedup_key=dedup_key[:128],
            is_read=False,
        )
    )
    await session.flush()
    return True


async def generate_reminders(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> GenerateRemindersResponse:
    """Scan bills, budgets, credit cards, and insurance to create deduplicated alerts."""
    today = date.today()
    created = 0
    prefs = await get_user_preferences(session, user_id=user_id)

    if prefs.notify_bills:
        bills = await list_bills(session, user_id=user_id)
        for bill in bills.bills:
            if bill.status == "overdue" and await _upsert_notification(
                session,
                user_id=user_id,
                dedup_key=f"bill-overdue-{bill.id}-{today}",
                category="bill",
                severity="critical",
                title=f"Overdue bill: {bill.title}",
                message=f"{bill.amount} {bill.currency} was due on {bill.due_date}.",
            ) or (
                bill.status == "upcoming"
                and bill.due_date <= today + timedelta(days=7)
                and await _upsert_notification(
                    session,
                    user_id=user_id,
                    dedup_key=f"bill-due-{bill.id}-{bill.due_date}",
                    category="bill",
                    severity="warning",
                    title=f"Upcoming bill: {bill.title}",
                    message=f"{bill.amount} {bill.currency} is due on {bill.due_date}.",
                )
            ):
                created += 1

    if prefs.notify_budgets:
        budgets = await list_budgets(session, user_id=user_id)
        for b in budgets.budgets:
            util = Decimal(b.utilization_pct)
            if (b.is_over_budget or util >= Decimal("80")) and await _upsert_notification(
                session,
                user_id=user_id,
                dedup_key=f"budget-alert-{b.id}-{b.end_date}",
                category="budget",
                severity="critical" if b.is_over_budget else "warning",
                title=f"Budget alert: {b.name}",
                message=f"Spent {b.spent_amount} of {b.amount_limit} {b.currency} ({util}%).",
            ):
                created += 1

    if prefs.notify_credit_cards:
        cards = await list_credit_cards(session, user_id=user_id)
        for card in cards.cards:
            if Decimal(card.utilization_pct) >= Decimal("70") and await _upsert_notification(
                session,
                user_id=user_id,
                dedup_key=f"card-util-{card.id}-{today.strftime('%Y-%m')}",
                category="credit_card",
                severity="warning",
                title=f"High card utilization: {card.card_name}",
                message=f"Utilization is {card.utilization_pct}% ({card.current_outstanding}).",
            ):
                created += 1

    if prefs.notify_insurance:
        policies = await list_policies(session, user_id=user_id)
        for p in policies.policies:
            if (
                p.status == "active"
                and today <= p.renewal_date <= today + timedelta(days=30)
                and await _upsert_notification(
                    session,
                    user_id=user_id,
                    dedup_key=f"ins-renew-{p.id}-{p.renewal_date}",
                    category="insurance",
                    severity="info",
                    title=f"Policy renewal soon: {p.policy_name}",
                    message=f"{p.insurer} policy renews on {p.renewal_date}.",
                )
            ):
                created += 1

    await session.commit()
    all_n = await list_notifications(session, user_id=user_id)
    return GenerateRemindersResponse(created_count=created, total_unread=all_n.unread_count)


async def mark_read(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    notification_id: uuid.UUID,
) -> NotificationResponse:
    notif = (
        await session.execute(
            select(Notification).where(
                Notification.id == notification_id,
                Notification.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if notif is None:
        raise NotFoundError("Notification not found.", code="NOTIFICATION_NOT_FOUND")
    if not notif.is_read:
        notif.is_read = True
        notif.read_at = datetime.now(UTC)
        await session.commit()
        await session.refresh(notif)
    return _to_resp(notif)


async def mark_all_read(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
) -> int:
    rows = list(
        (
            await session.execute(
                select(Notification).where(
                    Notification.user_id == user_id,
                    Notification.is_read.is_(False),
                )
            )
        )
        .scalars()
        .all()
    )
    now = datetime.now(UTC)
    for n in rows:
        n.is_read = True
        n.read_at = now
    await session.commit()
    return len(rows)
