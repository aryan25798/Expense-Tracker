"""Version 1 REST API router mounted at /api/v1."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter

from app.api.v1.cron import router as cron_router
from app.core.config import get_settings
from app.domains.accounts.router import router as accounts_router
from app.domains.agents.router import router as agents_router
from app.domains.ai_gateway.router import router as ai_gateway_router
from app.domains.analytics.router import router as analytics_router
from app.domains.auth.router import router as auth_router
from app.domains.automation.router import router as automation_router
from app.domains.bills.router import router as bills_router
from app.domains.budgets.router import router as budgets_router
from app.domains.bulk.router import router as bulk_router
from app.domains.credit_cards.router import router as credit_cards_router
from app.domains.documents.router import router as documents_router
from app.domains.goals.router import router as goals_router
from app.domains.governance.router import router as governance_router
from app.domains.insurance.router import router as insurance_router
from app.domains.investments.router import router as investments_router
from app.domains.ledger.router import router as ledger_router
from app.domains.loans.router import router as loans_router
from app.domains.market.router import router as market_router
from app.domains.mcp.router import router as mcp_router
from app.domains.net_worth.router import router as net_worth_router
from app.domains.notifications.router import router as notifications_router
from app.domains.preferences.router import router as preferences_router
from app.domains.purge.router import router as purge_router
from app.domains.search.router import router as search_router
from app.domains.subscriptions.router import router as subscriptions_router
from app.domains.sync.router import router as sync_router
from app.domains.tax.router import router as tax_router
from app.domains.transactions.router import router as transactions_router

router = APIRouter(prefix="/api/v1", tags=["v1"])
router.include_router(auth_router)
router.include_router(accounts_router)
router.include_router(ledger_router)
router.include_router(transactions_router)
router.include_router(credit_cards_router)
router.include_router(subscriptions_router)
router.include_router(budgets_router)
router.include_router(bills_router)
router.include_router(investments_router)
router.include_router(loans_router)
router.include_router(net_worth_router)
router.include_router(tax_router)
router.include_router(insurance_router)
router.include_router(ai_gateway_router)
router.include_router(agents_router)
router.include_router(documents_router)
router.include_router(mcp_router)
router.include_router(automation_router)
router.include_router(sync_router)
router.include_router(analytics_router)
router.include_router(notifications_router)
router.include_router(governance_router)
router.include_router(goals_router)
router.include_router(preferences_router)
router.include_router(search_router)
router.include_router(cron_router)
router.include_router(market_router)
router.include_router(bulk_router)
router.include_router(purge_router)

PLANNED_MODULES: list[dict[str, Any]] = [
    {"name": "auth", "phase": 1, "status": "active"},
    {"name": "accounts", "phase": 1, "status": "active"},
    {"name": "transactions", "phase": 1, "status": "active"},
    {"name": "ledger", "phase": 1, "status": "active"},
    {"name": "credit_cards", "phase": 2, "status": "active"},
    {"name": "subscriptions", "phase": 2, "status": "active"},
    {"name": "budgets", "phase": 2, "status": "active"},
    {"name": "bills", "phase": 2, "status": "active"},
    {"name": "loans", "phase": 3, "status": "active"},
    {"name": "investments", "phase": 3, "status": "active"},
    {"name": "net_worth", "phase": 3, "status": "active"},
    {"name": "tax", "phase": 3, "status": "active"},
    {"name": "insurance", "phase": 3, "status": "active"},
    {"name": "ai_gateway", "phase": 4, "status": "active"},
    {"name": "agents", "phase": 5, "status": "active"},
    {"name": "documents", "phase": 6, "status": "active"},
    {"name": "mcp", "phase": 7, "status": "active"},
    {"name": "automation", "phase": 7, "status": "active"},
    {"name": "sync", "phase": 8, "status": "active"},
    {"name": "analytics", "phase": 9, "status": "active"},
    {"name": "notifications", "phase": 9, "status": "active"},
    {"name": "audit", "phase": 10, "status": "active"},
    {"name": "governance", "phase": 10, "status": "active"},
]


@router.get("/meta")
async def get_meta() -> dict[str, Any]:
    """Return authoritative service metadata and current roadmap status."""
    settings = get_settings()
    return {
        "name": settings.app_name,
        "version": settings.app_version,
        "environment": settings.app_env,
        "phase": 10,
        "phase_label": "Production Ready — Complete Personal Finance Command Center",
        "default_currency": settings.default_currency,
        "default_timezone": settings.default_timezone,
        "temporal_enabled": settings.temporal_enabled,
        "modules": PLANNED_MODULES,
    }
