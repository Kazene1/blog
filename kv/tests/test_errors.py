"""错误契约测试。

前端依赖统一的 `{detail, code}` 结构做分支（401 跳登录、429 倒计时），
所以这里把「哪类错误必须是哪种状态码与 code」固定下来，防止重构时漂移。
"""

from __future__ import annotations


def test_unknown_api_route_returns_json_404(client):
    response = client.get("/api/does-not-exist")
    assert response.status_code == 404
    payload = response.json()
    assert payload["code"] == "http_error"
    assert payload["detail"]


def test_admin_route_requires_session(client):
    response = client.get("/api/admin/posts")
    assert response.status_code == 401
    assert response.json()["code"] == "unauthorized"


def test_validation_errors_use_400_and_code(admin_client):
    response = admin_client.post("/api/admin/posts", json={"title": "  ", "content_md": "x"})
    assert response.status_code == 400
    assert response.json()["code"] == "validation_error"


def test_not_found_uses_404_and_code(admin_client):
    response = admin_client.get("/api/admin/posts/9999")
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"


def test_schema_errors_are_422(admin_client):
    response = admin_client.post("/api/auth/login", json={"username": "x"})
    assert response.status_code == 422
    assert response.json()["code"] == "invalid_request"


def test_cross_site_post_is_forbidden(client):
    response = client.post(
        "/api/auth/login",
        json={"username": "tester", "password": "correct-horse-9"},
        headers={"origin": "https://evil.example"},
    )
    assert response.status_code == 403
    assert response.json()["code"] == "forbidden"


def test_rate_limit_carries_retry_after(client):
    for _ in range(5):
        client.post("/api/auth/login", json={"username": "tester", "password": "wrong-password"})
    response = client.post("/api/auth/login", json={"username": "tester", "password": "wrong-password"})
    assert response.status_code == 429
    assert response.json()["code"] == "rate_limited"
    assert int(response.headers["retry-after"]) >= 1


def test_media_rejection_is_validation_error(admin_client):
    response = admin_client.post(
        "/api/admin/media",
        files={"file": ("note.txt", b"hello", "text/plain")},
    )
    assert response.status_code == 400
    assert response.json()["code"] == "validation_error"


def test_page_shells_reference_the_module_entrypoints(client):
    home = client.get("/")
    assert home.status_code == 200
    assert 'src="/static/site/assets/app.js"' in home.text
    assert "<!--KV_META-->" not in home.text  # 已被真实 meta 替换

    admin = client.get("/admin/")
    assert 'src="/static/admin/assets/app.js"' in admin.text
    assert "admin.js" not in admin.text

    missing = client.get("/post/no-such-post")
    assert missing.status_code == 404


def test_health_endpoint(client):
    response = client.get("/healthz")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"
