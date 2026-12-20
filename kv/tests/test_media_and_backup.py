"""媒体上传与备份导入导出。"""

import io

from app.core.config import settings

PNG_BYTES = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06"
    b"\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01\x00\x00\x05\x00"
    b"\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
)


def upload(client, name="pixel.png", payload=PNG_BYTES, mime="image/png"):
    return client.post(
        "/api/admin/media",
        files={"file": (name, io.BytesIO(payload), mime)},
    )


def test_upload_serve_and_delete(admin_client):
    response = upload(admin_client)
    assert response.status_code == 201, response.text
    media = response.json()["media"]
    assert media["mime"] == "image/png"
    assert media["url"].startswith("/media/")

    served = admin_client.get(media["url"])
    assert served.status_code == 200
    assert served.headers["content-type"] == "image/png"
    assert served.content == PNG_BYTES

    listing = admin_client.get("/api/admin/media").json()
    assert listing["total"] == 1

    assert admin_client.delete(f"/api/admin/media/{media['id']}").status_code == 200
    assert admin_client.get(media["url"]).status_code == 404
    assert not any(settings.media_dir.iterdir())


def test_upload_rejects_non_image(admin_client):
    response = upload(admin_client, "evil.png", b"<svg onload=alert(1)>", "image/png")
    assert response.status_code == 400
    assert "PNG" in response.json()["detail"]


def test_upload_rejects_oversized(admin_client):
    payload = PNG_BYTES + b"\x00" * (settings.max_upload_bytes + 10)
    response = upload(admin_client, "big.png", payload)
    assert response.status_code == 400


def test_media_requires_auth(client):
    assert upload(client).status_code == 401


def test_backup_roundtrip(admin_client):
    post = admin_client.post("/api/admin/posts", json={
        "title": "备份我", "content_md": "内容", "status": "published", "tags": ["备份"],
    }).json()
    admin_client.put("/api/admin/settings", json={"site_title": "备份测试站"})
    admin_client.post("/api/comments", json={
        "post_slug": "备份我", "author": "路人", "content": "评论",
    })

    exported = admin_client.get("/api/admin/backup")
    assert exported.status_code == 200
    assert "attachment" in exported.headers["content-disposition"]
    payload = exported.json()
    assert payload["format"] == "kv-backup"
    assert len(payload["posts"]) == 1

    assert admin_client.delete(f"/api/admin/posts/{post['id']}").status_code == 200
    assert admin_client.get("/api/posts").json()["total"] == 0

    restored = admin_client.post("/api/admin/restore", json=payload)
    assert restored.status_code == 200
    assert restored.json()["restored"]["posts"] == 1
    assert admin_client.get("/api/posts").json()["total"] == 1
    assert admin_client.get("/api/admin/settings").json()["settings"]["site_title"] == "备份测试站"


def test_restore_rejects_foreign_file(admin_client):
    response = admin_client.post("/api/admin/restore", json={"hello": "world"})
    assert response.status_code == 400
    assert "备份" in response.json()["detail"]


def test_settings_validation(admin_client):
    response = admin_client.put("/api/admin/settings", json={"posts_per_page": 999})
    assert response.status_code == 422
    updated = admin_client.put("/api/admin/settings", json={"site_title": "新标题", "comments_enabled": False})
    assert updated.json()["settings"]["site_title"] == "新标题"
    assert updated.json()["settings"]["comments_enabled"] is False
    assert admin_client.get("/api/site").json()["site"]["site_title"] == "新标题"
