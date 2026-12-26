"""Verify Alembic migration upgrade and downgrade execute cleanly."""

from __future__ import annotations

from pathlib import Path

from alembic.config import Config

from alembic import command


def test_alembic_upgrade_and_downgrade_sqlite(tmp_path: Path) -> None:
    db_file = tmp_path / "migration_test.db"
    backend_dir = Path(__file__).resolve().parent.parent
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.set_main_option("sqlalchemy.url", f"sqlite+aiosqlite:///{db_file.as_posix()}")

    command.upgrade(cfg, "head")
    assert db_file.exists()

    command.downgrade(cfg, "base")
