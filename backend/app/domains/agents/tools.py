"""Permissioned domain tool definitions and audited executor for agents."""

from __future__ import annotations

import time
import uuid
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.domains.accounts.service import list_accounts
from app.domains.agents.models import AIMemory, AIToolCall
from app.domains.agents.registry import AgentSpec
from app.domains.ai_gateway.adapters import ToolCall, ToolDefinition
from app.domains.auth.models import User
from app.domains.automation.models import (
    AutomationApproval,
    AutomationLevel,
    AutomationRule,
    AutomationRun,
)
from app.domains.bills.service import list_bills
from app.domains.budgets.service import list_budgets
from app.domains.credit_cards.service import list_credit_cards
from app.domains.insurance.service import list_policies
from app.domains.investments.service import list_holdings
from app.domains.ledger.service import get_trial_balance
from app.domains.loans.service import list_loans
from app.domains.net_worth.service import compute_current_net_worth
from app.domains.subscriptions.service import list_subscriptions
from app.domains.tax.service import get_tax_summary
from app.domains.transactions.models import TransactionType
from app.domains.transactions.service import list_transactions

TOOL_DEFINITIONS: dict[str, ToolDefinition] = {
    "get_accounts_summary": ToolDefinition(
        name="get_accounts_summary",
        description="Get all active user accounts with ledger-computed balances and net worth.",
        parameters={"type": "object", "properties": {}},
    ),
    "get_recent_transactions": ToolDefinition(
        name="get_recent_transactions",
        description="List recent transactions with optional search filter.",
        parameters={
            "type": "object",
            "properties": {
                "limit": {"type": "integer"},
                "search": {"type": "string"},
            },
        },
    ),
    "get_trial_balance": ToolDefinition(
        name="get_trial_balance",
        description="Verify double-entry ledger balance (total debits vs credits).",
        parameters={"type": "object", "properties": {"currency": {"type": "string"}}},
    ),
    "get_credit_cards": ToolDefinition(
        name="get_credit_cards",
        description="Get credit cards, outstanding balances, and utilization percentages.",
        parameters={"type": "object", "properties": {}},
    ),
    "get_subscriptions": ToolDefinition(
        name="get_subscriptions",
        description="Get active/paused subscriptions and monthly/annual commitment totals.",
        parameters={"type": "object", "properties": {}},
    ),
    "get_budgets": ToolDefinition(
        name="get_budgets",
        description="Get budgets with ledger-computed spend and utilization.",
        parameters={"type": "object", "properties": {}},
    ),
    "get_bills": ToolDefinition(
        name="get_bills",
        description="Get upcoming, overdue, and paid bills and EMIs.",
        parameters={"type": "object", "properties": {}},
    ),
    "get_investments": ToolDefinition(
        name="get_investments",
        description="Get investment holdings, cost basis, gains, and asset allocation.",
        parameters={"type": "object", "properties": {}},
    ),
    "get_loans": ToolDefinition(
        name="get_loans",
        description="Get active and closed loans with remaining principal and EMI totals.",
        parameters={"type": "object", "properties": {}},
    ),
    "get_net_worth": ToolDefinition(
        name="get_net_worth",
        description="Compute authoritative net worth combining ledger and standalone investments.",
        parameters={"type": "object", "properties": {"currency": {"type": "string"}}},
    ),
    "get_tax_summary": ToolDefinition(
        name="get_tax_summary",
        description="Get Indian FY tax summary comparing New vs Old regime.",
        parameters={"type": "object", "properties": {"financial_year": {"type": "string"}}},
    ),
    "get_insurance_policies": ToolDefinition(
        name="get_insurance_policies",
        description="Get insurance policies, total coverage, premiums, and renewals due.",
        parameters={"type": "object", "properties": {}},
    ),
    "get_user_memories": ToolDefinition(
        name="get_user_memories",
        description="Retrieve saved user preference and goal memories.",
        parameters={"type": "object", "properties": {}},
    ),
    "save_user_memory": ToolDefinition(
        name="save_user_memory",
        description="Save or update a user preference, goal, or constraint memory.",
        parameters={
            "type": "object",
            "properties": {
                "category": {"type": "string"},
                "key": {"type": "string"},
                "content": {"type": "string"},
            },
            "required": ["key", "content"],
        },
    ),
    "record_transaction": ToolDefinition(
        name="record_transaction",
        description="Record a validated double-entry transaction using existing account UUIDs.",
        parameters={
            "type": "object",
            "properties": {
                "tx_type": {"type": "string"},
                "amount": {"type": "string"},
                "currency": {"type": "string"},
                "source_account_id": {"type": "string"},
                "destination_account_id": {"type": "string"},
                "description": {"type": "string"},
                "merchant": {"type": "string"},
            },
            "required": [
                "tx_type",
                "amount",
                "source_account_id",
                "destination_account_id",
                "description",
            ],
        },
    ),
}


def tools_for_agent(agent_spec: AgentSpec) -> list[ToolDefinition]:
    return [
        TOOL_DEFINITIONS[name]
        for name in sorted(agent_spec.allowed_tools)
        if name in TOOL_DEFINITIONS
    ]


async def _dispatch_tool(
    session: AsyncSession,
    *,
    user: User,
    tool_name: str,
    args: dict[str, Any],
    idempotency_key: str,
) -> dict[str, Any]:
    if tool_name == "get_accounts_summary":
        return (await list_accounts(session, user_id=user.id)).model_dump(mode="json")
    if tool_name == "get_recent_transactions":
        limit = int(args.get("limit", 15))
        search = args.get("search")
        return (
            await list_transactions(
                session,
                user_id=user.id,
                limit=min(max(limit, 1), 50),
                search=str(search) if search else None,
            )
        ).model_dump(mode="json")
    if tool_name == "get_trial_balance":
        ccy = str(args.get("currency") or user.base_currency)
        return (await get_trial_balance(session, user_id=user.id, currency=ccy)).model_dump(
            mode="json"
        )
    if tool_name == "get_credit_cards":
        return (await list_credit_cards(session, user_id=user.id)).model_dump(mode="json")
    if tool_name == "get_subscriptions":
        return (await list_subscriptions(session, user_id=user.id)).model_dump(mode="json")
    if tool_name == "get_budgets":
        return (await list_budgets(session, user_id=user.id)).model_dump(mode="json")
    if tool_name == "get_bills":
        return (await list_bills(session, user_id=user.id)).model_dump(mode="json")
    if tool_name == "get_investments":
        return (await list_holdings(session, user_id=user.id)).model_dump(mode="json")
    if tool_name == "get_loans":
        return (await list_loans(session, user_id=user.id)).model_dump(mode="json")
    if tool_name == "get_net_worth":
        ccy = str(args.get("currency") or user.base_currency)
        return (
            await compute_current_net_worth(session, user_id=user.id, currency=ccy)
        ).model_dump(mode="json")
    if tool_name == "get_tax_summary":
        fy = str(args.get("financial_year") or "FY2025-26")
        return (
            await get_tax_summary(session, user_id=user.id, financial_year=fy)
        ).model_dump(mode="json")
    if tool_name == "get_insurance_policies":
        return (await list_policies(session, user_id=user.id)).model_dump(mode="json")
    if tool_name == "get_user_memories":
        rows = list(
            (
                await session.execute(
                    select(AIMemory)
                    .where(AIMemory.user_id == user.id)
                    .order_by(AIMemory.updated_at.desc())
                )
            )
            .scalars()
            .all()
        )
        return {
            "memories": [
                {"id": str(m.id), "category": m.category, "key": m.key, "content": m.content}
                for m in rows
            ]
        }
    if tool_name == "save_user_memory":
        key = str(args["key"]).strip()[:120]
        content = str(args["content"]).strip()[:500]
        category = str(args.get("category") or "preference")[:24]
        existing = (
            await session.execute(
                select(AIMemory).where(AIMemory.user_id == user.id, AIMemory.key == key)
            )
        ).scalar_one_or_none()
        if existing is None:
            mem = AIMemory(user_id=user.id, category=category, key=key, content=content)
            session.add(mem)
            await session.flush()
        else:
            existing.category = category
            existing.content = content
            mem = existing
        await session.flush()
        return {"saved": True, "id": str(mem.id), "key": mem.key, "content": mem.content}
    if tool_name == "record_transaction":
        from datetime import UTC, datetime

        # Validate inputs strictly before queueing approval
        tx_type = TransactionType(str(args["tx_type"]))
        amount = Decimal(str(args["amount"]))
        if amount <= Decimal("0"):
            raise ValueError("Transaction amount must be positive.")
        currency = str(args.get("currency") or user.base_currency).upper()
        source_id = uuid.UUID(str(args["source_account_id"]))
        dest_id = uuid.UUID(str(args["destination_account_id"]))
        description = str(args["description"]).strip()
        merchant = str(args["merchant"]).strip() if args.get("merchant") else None

        # Reuse or create the user-scoped rule that anchors AI write approvals
        rule = (
            await session.execute(
                select(AutomationRule).where(
                    AutomationRule.user_id == user.id,
                    AutomationRule.workflow_type == "ai_action",
                )
            )
        ).scalar_one_or_none()
        if rule is None:
            rule = AutomationRule(
                user_id=user.id,
                name="AI Copilot Actions",
                workflow_type="ai_action",
                automation_level=AutomationLevel.SUGGESTED.value,
                schedule_cron="manual",
                status="active",
                config_json={"source": "ai_copilot"},
            )
            session.add(rule)
            await session.flush()

        run = AutomationRun(
            user_id=user.id,
            rule_id=rule.id,
            status="awaiting_approval",
            summary=f"AI proposed {tx_type.value}: {amount} {currency} — {description}"[:500],
            result_json={"tool_name": "record_transaction", "idempotency_key": idempotency_key},
            started_at=datetime.now(UTC),
        )
        session.add(run)
        await session.flush()

        approval = AutomationApproval(
            user_id=user.id,
            run_id=run.id,
            action_type="ai_record_transaction",
            description=(
                f"Record {tx_type.value} of {amount} {currency}: {description}"
                + (f" ({merchant})" if merchant else "")
            )[:500],
            proposed_payload={
                "tx_type": tx_type.value,
                "amount": str(amount),
                "currency": currency,
                "source_account_id": str(source_id),
                "destination_account_id": str(dest_id),
                "description": description,
                "merchant": merchant,
                "idempotency_key": idempotency_key,
            },
            status="pending",
        )
        session.add(approval)
        await session.flush()
        return {
            "recorded": False,
            "requires_approval": True,
            "approval_id": str(approval.id),
            "status": "pending",
            "message": (
                "Transaction queued for human approval in Automation → Approvals. "
                "It will post to the ledger only after you approve it."
            ),
        }

    raise ValueError(f"Unknown tool '{tool_name}'.")


async def execute_permissioned_tool(
    session: AsyncSession,
    *,
    user: User,
    agent_spec: AgentSpec,
    execution_id: uuid.UUID,
    tool_call: ToolCall,
) -> AIToolCall:
    """Enforce agent tool permission boundaries, execute tool, and persist audit record."""
    start = time.perf_counter()
    idem_key = f"agent-{execution_id}-{tool_call.id or tool_call.name}"[:128]

    if tool_call.name not in agent_spec.allowed_tools:
        record = AIToolCall(
            user_id=user.id,
            execution_id=execution_id,
            agent_name=agent_spec.name,
            tool_name=tool_call.name,
            arguments_json=tool_call.arguments,
            result_json={
                "error": "TOOL_PERMISSION_DENIED",
                "message": (
                    f"Agent '{agent_spec.name}' is not permitted to call '{tool_call.name}'."
                ),
            },
            status="denied",
            latency_ms=0,
            idempotency_key=idem_key,
        )
        session.add(record)
        await session.flush()
        return record

    try:
        result = await _dispatch_tool(
            session,
            user=user,
            tool_name=tool_call.name,
            args=tool_call.arguments,
            idempotency_key=idem_key,
        )
        status = "ok"
    except Exception as exc:
        result = {"error": type(exc).__name__, "message": str(exc)[:300]}
        status = "error"

    latency_ms = int((time.perf_counter() - start) * 1000)
    record = AIToolCall(
        user_id=user.id,
        execution_id=execution_id,
        agent_name=agent_spec.name,
        tool_name=tool_call.name,
        arguments_json=tool_call.arguments,
        result_json=result,
        status=status,
        latency_ms=latency_ms,
        idempotency_key=idem_key,
    )
    session.add(record)
    await session.flush()
    return record
