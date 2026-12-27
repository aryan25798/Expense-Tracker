"""Alembic async migration environment configured from application settings."""

from __future__ import annotations

import asyncio
from logging.config import fileConfig

from alembic import context
from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

from app.core.config import get_settings
from app.core.database import Base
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

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def _get_url() -> str:
    configured = config.get_main_option("sqlalchemy.url")
    if configured:
        return configured
    settings = get_settings()
    if not settings.database_url_async:
        raise RuntimeError("DATABASE_URL must be configured to run Alembic migrations.")
    return settings.database_url_async


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode."""
    context.configure(
        url=_get_url(),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    """Run migrations in 'online' mode using an async SQLAlchemy engine."""
    section = config.get_section(config.config_ini_section, {})
    section["sqlalchemy.url"] = _get_url()

    connectable = async_engine_from_config(
        section,
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)

    await connectable.dispose()


def run_migrations_online() -> None:
    url = _get_url()
    if url.startswith("sqlite+"):
        asyncio.run(run_async_migrations())
    else:
        asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
