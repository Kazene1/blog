"""认证：初始化、登录、会话、同源校验、限流。"""

from .conftest import ADMIN, SETUP_TOKEN


def test_requires_setup_before_write(client):
    state = client.get("/api/auth/state").json()
    assert state["initialized"] is False
    response = client.post("/api/auth/login", json=ADMIN)
    assert response.status_code == 401


def test_setup_rejects_wrong_token(client):
    response = client.post(
        "/api/auth/setup",
        json={"token": "nope", "username": "tester", "password": "correct-horse-9"},
    )
    assert response.status_code == 403


def test_setup_creates_admin_and_session(admin_client):
    state = admin_client.get("/api/auth/state").json()
    assert state["initialized"] is True
    assert state["user"]["username"] == ADMIN["username"]
    assert admin_client.get("/api/auth/me").status_code == 200


def test_setup_twice_conflicts(admin_client):
    response = admin_client.post(
        "/api/auth/setup",
        json={"token": SETUP_TOKEN, "username": "second", "password": "correct-horse-9"},
    )
    assert response.status_code == 409


def test_login_logout_cycle(client):
    client.post(
        "/api/auth/setup",
        json={"token": SETUP_TOKEN, "username": ADMIN["username"], "password": ADMIN["password"]},
    )
    client.post("/api/auth/logout")
    assert client.get("/api/auth/me").status_code == 401

    bad = client.post("/api/auth/login", json={"username": ADMIN["username"], "password": "wrong-pass-1"})
    assert bad.status_code == 401

    good = client.post("/api/auth/login", json=ADMIN)
    assert good.status_code == 200
    assert client.get("/api/auth/me").status_code == 200


def test_login_is_rate_limited(client):
    client.post(
        "/api/auth/setup",
        json={"token": SETUP_TOKEN, "username": ADMIN["username"], "password": ADMIN["password"]},
    )
    for _ in range(5):
        client.post("/api/auth/login", json={"username": ADMIN["username"], "password": "wrong-pass-1"})
    response = client.post("/api/auth/login", json={"username": ADMIN["username"], "password": "wrong-pass-1"})
    assert response.status_code == 429
    assert "Retry-After" in response.headers


def test_cross_origin_write_is_rejected(client):
    response = client.post(
        "/api/auth/login",
        json=ADMIN,
        headers={"Origin": "https://evil.example"},
    )
    assert response.status_code == 403


def test_admin_endpoints_require_session(client):
    assert client.get("/api/admin/posts").status_code == 401
    assert client.post("/api/admin/posts", json={"title": "x"}).status_code == 401


def test_password_change_invalidates_sessions(admin_client):
    response = admin_client.post(
        "/api/auth/password",
        json={"current_password": ADMIN["password"], "new_password": "another-pass-9"},
    )
    assert response.status_code == 200
    assert admin_client.get("/api/auth/me").status_code == 401
    login = admin_client.post("/api/auth/login", json={"username": ADMIN["username"], "password": "another-pass-9"})
    assert login.status_code == 200
