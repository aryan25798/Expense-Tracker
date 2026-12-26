"""Integration tests for user registration, login, refresh rotation, and logout."""

from __future__ import annotations

from httpx import AsyncClient


async def test_register_login_refresh_logout_flow(api_client: AsyncClient) -> None:
    reg = await api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "Owner@Example.com",
            "password": "StrongPassword!123",
            "display_name": "Test Owner",
            "base_currency": "inr",
            "timezone": "Asia/Kolkata",
        },
    )
    assert reg.status_code == 201
    reg_body = reg.json()
    assert reg_body["user"]["email"] == "owner@example.com"
    assert reg_body["user"]["base_currency"] == "INR"
    access_token = reg_body["access_token"]
    refresh_token = reg_body["refresh_token"]

    dup = await api_client.post(
        "/api/v1/auth/register",
        json={
            "email": "owner@example.com",
            "password": "StrongPassword!123",
            "display_name": "Duplicate",
        },
    )
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "EMAIL_EXISTS"

    unauth = await api_client.get("/api/v1/auth/me")
    assert unauth.status_code == 401

    me = await api_client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    assert me.status_code == 200
    assert me.json()["display_name"] == "Test Owner"

    bad_login = await api_client.post(
        "/api/v1/auth/login",
        json={"email": "owner@example.com", "password": "WrongPassword"},
    )
    assert bad_login.status_code == 401

    login = await api_client.post(
        "/api/v1/auth/login",
        json={"email": "owner@example.com", "password": "StrongPassword!123"},
    )
    assert login.status_code == 200

    # Refresh token rotation: old token must be invalidated after use.
    rotated = await api_client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": refresh_token},
    )
    assert rotated.status_code == 200
    new_refresh = rotated.json()["refresh_token"]
    assert new_refresh != refresh_token

    reused = await api_client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": refresh_token},
    )
    assert reused.status_code == 401

    logout = await api_client.post(
        "/api/v1/auth/logout",
        json={"refresh_token": new_refresh},
    )
    assert logout.status_code == 204

    after_logout = await api_client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": new_refresh},
    )
    assert after_logout.status_code == 401
