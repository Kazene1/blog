"""评论：开关、审核、蜜罐、限流、后台管理。"""

from .conftest import create_post


def comment_payload(slug, **overrides):
    payload = {"post_slug": slug, "author": "读者", "content": "写得好", "email": "", "website": ""}
    payload.update(overrides)
    return payload


def test_comment_flow_with_moderation(admin_client):
    slug = create_post(admin_client)["slug"]
    admin_client.put("/api/admin/settings", json={"comments_need_review": True})

    created = admin_client.post("/api/comments", json=comment_payload(slug))
    assert created.status_code == 201
    assert created.json()["status"] == "pending"
    assert admin_client.get(f"/api/posts/{slug}").json()["comments"] == []

    pending = admin_client.get("/api/admin/comments?status=pending").json()
    comment_id = pending["items"][0]["id"]
    assert pending["counts"]["pending"] == 1

    assert admin_client.put(f"/api/admin/comments/{comment_id}", json={"status": "approved"}).status_code == 200
    detail = admin_client.get(f"/api/posts/{slug}").json()
    assert [c["author"] for c in detail["comments"]] == ["读者"]


def test_comment_without_moderation_is_visible(admin_client):
    slug = create_post(admin_client)["slug"]
    response = admin_client.post("/api/comments", json=comment_payload(slug))
    assert response.json()["status"] == "approved"
    assert len(admin_client.get(f"/api/posts/{slug}").json()["comments"]) == 1


def test_honeypot_is_swallowed(admin_client):
    slug = create_post(admin_client)["slug"]
    response = admin_client.post("/api/comments", json=comment_payload(slug, hp="i-am-bot"))
    assert response.status_code == 201
    assert response.json()["status"] == "pending"
    assert admin_client.get("/api/admin/comments").json()["items"] == []


def test_comments_can_be_disabled(admin_client):
    slug = create_post(admin_client)["slug"]
    admin_client.put("/api/admin/settings", json={"comments_enabled": False})
    assert admin_client.post("/api/comments", json=comment_payload(slug)).status_code == 403
    assert admin_client.get(f"/api/posts/{slug}").json()["comments_open"] is False


def test_comment_rate_limit(admin_client):
    slug = create_post(admin_client)["slug"]
    codes = [admin_client.post("/api/comments", json=comment_payload(slug)).status_code for _ in range(5)]
    assert codes[:3] == [201, 201, 201]
    assert 429 in codes


def test_bad_website_is_rejected(admin_client):
    slug = create_post(admin_client)["slug"]
    response = admin_client.post("/api/comments", json=comment_payload(slug, website="javascript:alert(1)"))
    assert response.status_code == 400


def test_bulk_and_delete(admin_client):
    slug = create_post(admin_client)["slug"]
    ids = [admin_client.post("/api/comments", json=comment_payload(slug, content=f"第 {i} 条")).json()["comment"]["id"]
           for i in range(2)]
    bulk = admin_client.post("/api/admin/comments/bulk", json={"ids": ids, "status": "spam"})
    assert bulk.json()["changed"] == 2
    assert admin_client.delete(f"/api/admin/comments/{ids[0]}").status_code == 200
    assert admin_client.delete("/api/admin/comments/9999").status_code == 404
