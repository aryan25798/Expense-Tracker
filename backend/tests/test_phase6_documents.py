"""Integration tests for Phase 6 document upload, scanning, extraction, review, and import."""

from __future__ import annotations

import io

from httpx import AsyncClient
from openpyxl import Workbook


async def _setup_user(client: AsyncClient, email: str) -> tuple[dict[str, str], dict[str, str]]:
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "StrongPassword!123", "display_name": "Doc User"},
    )
    assert reg.status_code == 201
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}
    bank = await client.post(
        "/api/v1/accounts",
        headers=headers,
        json={
            "name": "Statement Bank",
            "account_type": "asset",
            "subtype": "bank",
            "currency": "INR",
            "opening_balance": "50000.00",
        },
    )
    all_acc = (await client.get("/api/v1/accounts", headers=headers)).json()["accounts"]
    ids = {
        "bank": bank.json()["id"],
        "expense": next(a["id"] for a in all_acc if a["account_type"] == "expense"),
        "income": next(a["id"] for a in all_acc if a["account_type"] == "income"),
    }
    return headers, ids


async def test_csv_upload_preserves_ambiguous_row_reviews_and_imports(
    api_client: AsyncClient,
) -> None:
    headers, ids = await _setup_user(api_client, "csvdoc@example.com")
    csv_bytes = (
        b"date,description,debit,credit,merchant\n"
        b"2026-12-01,Grocery Run,1500.00,,BigBasket\n"
        b"2026-12-02,Freelance Payout,,5000.00,Acme Corp\n"
        b"2026-12-03,Bad Row,not-a-number,,Mystery\n"
    )

    up = await api_client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": ("statement.csv", csv_bytes, "text/csv")},
        data={"document_category": "bank_statement"},
    )
    assert up.status_code == 201
    body = up.json()
    doc_id = body["document"]["id"]
    items = body["items"]
    assert len(items) == 3
    assert items[2]["review_status"] == "ambiguous"
    assert body["document"]["reconciliation_summary"]["ambiguous_count"] == 1

    # Approve first 2 rows, reject ambiguous row.
    for valid_item in items[:2]:
        r = await api_client.patch(
            f"/api/v1/documents/{doc_id}/items/{valid_item['id']}",
            headers=headers,
            json={"review_status": "approved"},
        )
        assert r.status_code == 200
    rej = await api_client.patch(
        f"/api/v1/documents/{doc_id}/items/{items[2]['id']}",
        headers=headers,
        json={"review_status": "rejected"},
    )
    assert rej.status_code == 200

    # Batch import into double-entry ledger.
    imp = await api_client.post(
        f"/api/v1/documents/{doc_id}/import",
        headers=headers,
        json={
            "asset_account_id": ids["bank"],
            "expense_account_id": ids["expense"],
            "income_account_id": ids["income"],
        },
    )
    assert imp.status_code == 200
    assert imp.json()["imported_count"] == 2
    assert imp.json()["skipped_count"] == 1

    # Bank = 50,000 - 1,500 + 5,000 = 53,500
    bank = (await api_client.get(f"/api/v1/accounts/{ids['bank']}", headers=headers)).json()
    assert bank["balance"] == "53500.0000"

    # Re-uploading identical statement detects duplicates!
    dup_up = await api_client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": ("statement_copy.csv", csv_bytes, "text/csv")},
    )
    assert dup_up.status_code == 201
    assert dup_up.json()["document"]["reconciliation_summary"]["duplicate_count"] == 2


async def test_xlsx_upload_extracts_rows(api_client: AsyncClient) -> None:
    headers, _ = await _setup_user(api_client, "xlsx@example.com")
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.append(["date", "description", "debit", "credit"])
    ws.append(["2026-12-10", "Electricity Bill", "1250.50", ""])
    buf = io.BytesIO()
    wb.save(buf)

    up = await api_client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={
            "file": (
                "bill.xlsx",
                buf.getvalue(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert up.status_code == 201
    assert up.json()["document"]["file_format"] == "xlsx"
    assert len(up.json()["items"]) == 1
    assert up.json()["items"][0]["amount"] == "1250.5000"


async def test_malware_signature_blocked_and_tenant_isolated(api_client: AsyncClient) -> None:
    headers_a, _ = await _setup_user(api_client, "seca@example.com")
    headers_b, _ = await _setup_user(api_client, "secb@example.com")

    eicar = b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
    bad = await api_client.post(
        "/api/v1/documents/upload",
        headers=headers_a,
        files={"file": ("evil.csv", eicar, "text/csv")},
    )
    assert bad.status_code == 422
    assert bad.json()["error"]["code"] == "MALWARE_DETECTED"

    good = await api_client.post(
        "/api/v1/documents/upload",
        headers=headers_a,
        files={"file": ("ok.csv", b"date,description,amount\n2026-12-01,Tea,40\n", "text/csv")},
    )
    doc_id = good.json()["document"]["id"]
    other = await api_client.get(f"/api/v1/documents/{doc_id}", headers=headers_b)
    assert other.status_code == 404
