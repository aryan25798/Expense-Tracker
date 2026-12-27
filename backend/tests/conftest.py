"""Shared pytest fixtures providing isolated async SQLite DB + FastAPI clients."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

import pytest
import pytest_asyncio
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.database import Base, get_db_session
from app.core.rate_limit import rate_limiter
from app.domains.accounts import models as _accounts_models  # noqa: F401
from app.domains.agents import models as _agents_models  # noqa: F401
from app.domains.ai_gateway import models as _ai_gateway_models  # noqa: F401
from app.domains.audit import models as _audit_models  # noqa: F401
from app.domains.auth import models as _auth_models  # noqa: F401
from app.domains.automation import models as _automation_models  # noqa: F401
from app.domains.bills import models as _bills_models  # noqa: F401
from app.domains.budgets import models as _budgets_models  # noqa: F401
from app.domains.bulk import models as _bulk_models  # noqa: F401
from app.domains.credit_cards import models as _credit_cards_models  # noqa: F401
from app.domains.documents import models as _documents_models  # noqa: F401
from app.domains.goals import models as _goals_models  # noqa: F401
from app.domains.insurance import models as _insurance_models  # noqa: F401
from app.domains.investments import models as _investments_models  # noqa: F401
from app.domains.ledger import models as _ledger_models  # noqa: F401
from app.domains.loans import models as _loans_models  # noqa: F401
from app.domains.mcp import models as _mcp_models  # noqa: F401
from app.domains.net_worth import models as _net_worth_models  # noqa: F401
from app.domains.notifications import models as _notifications_models  # noqa: F401
from app.domains.preferences import models as _preferences_models  # noqa: F401
from app.domains.subscriptions import models as _subscriptions_models  # noqa: F401
from app.domains.tax import models as _tax_models  # noqa: F401
from app.domains.transactions import models as _transactions_models  # noqa: F401
from app.main import create_app


@pytest.fixture(autouse=True)
def _reset_rate_limiter() -> None:
    rate_limiter.reset()


@pytest.fixture
def client() -> TestClient:
    """Provide a synchronous FastAPI TestClient for stateless Phase 0 probe tests."""
    app = create_app()
    with TestClient(app) as test_client:
        yield test_client


@pytest_asyncio.fixture
async def db_session() -> AsyncIterator[AsyncSession]:
    """Provide an isolated in-memory async SQLite session with FK enforcement."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")

    @event.listens_for(engine.sync_engine, "connect")
    def _enable_sqlite_fk(dbapi_connection: Any, _connection_record: Any) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory() as session:
        yield session

    await engine.dispose()


@pytest_asyncio.fixture
async def api_client(db_session: AsyncSession) -> AsyncIterator[AsyncClient]:
    """Provide an async HTTPX client wired to the isolated test DB session."""
    app = create_app()

    async def _override_get_db() -> AsyncIterator[AsyncSession]:
        yield db_session

    app.dependency_overrides[get_db_session] = _override_get_db

    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://testserver",
    ) as async_client:
        yield async_client

    app.dependency_overrides.clear()
