"""测试夹具：每个测试用干净的数据库和独立的客户端。"""

from __future__ import annotations

import os
import shutil
import tempfile
from pathlib import Path

import pytest

TEST_DATA = Path(tempfile.mkdtemp(prefix="kv-tests-"))
os.environ["KV_DATA_DIR"] = str(TEST_DATA)
os.environ["KV_DEV"] = "1"
os.environ["KV_SECURE_COOKIE"] = "0"
os.environ["KV_SETUP_TOKEN"] = "test-setup-token"
os.environ["KV_LOGIN_LIMIT"] = "5"
os.environ["KV_COMMENT_LIMIT"] = "3"

from app.core import db  # noqa: E402
from app.main import app  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

SETUP_TOKEN = "test-setup-token"
ADMIN = {"username": "tester", "password": "correct-horse-9"}


def pytest_sessionfinish(session, exitstatus):
    shutil.rmtree(TEST_DATA, ignore_errors=True)


@pytest.fixture(autouse=True)
def clean_database():
    db.migrate()
    with db.connection() as conn:
        for table in ("comments", "post_tags", "posts", "media", "sessions", "users", "rate_events"):
            conn.execute(f"DELETE FROM {table}")
        conn.execute("DELETE FROM settings")
    db.migrate()
    yield


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def admin_client(client):
    response = client.post(
        "/api/auth/setup",
        json={"token": SETUP_TOKEN, "username": ADMIN["username"], "password": ADMIN["password"]},
    )
    assert response.status_code == 201, response.text
    return client


def create_post(client, **overrides):
    payload = {
        "title": "第一篇文章",
        "content_md": "# 标题\n\n正文内容。",
        "status": "published",
        "tags": ["测试"],
    }
    payload.update(overrides)
    response = client.post("/api/admin/posts", json=payload)
    assert response.status_code == 201, response.text
    return response.json()
