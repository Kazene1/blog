"""文章接口：发布流程、详情、分页、标签、草稿隔离。"""

from .conftest import create_post


def test_public_list_starts_empty(client):
    data = client.get("/api/posts").json()
    assert data["total"] == 0
    assert data["items"] == []
    assert data["pages"] == 1


def test_create_and_read_post(admin_client):
    created = create_post(admin_client, title="你好，世界", tags=["生活", "随笔"])
    slug = created["slug"]
    assert slug

    listing = admin_client.get("/api/posts").json()
    assert listing["total"] == 1
    assert listing["items"][0]["title"] == "你好，世界"
    assert listing["items"][0]["tags"] == ["生活", "随笔"]

    detail = admin_client.get(f"/api/posts/{slug}").json()
    assert detail["content_html"].startswith("<h1>")
    assert detail["reading_minutes"] >= 1


def test_draft_is_hidden_from_public(admin_client):
    create_post(admin_client, title="草稿", status="draft")
    assert admin_client.get("/api/posts").json()["total"] == 0
    assert admin_client.get("/api/posts/draft").status_code == 404
    listed = admin_client.get("/api/admin/posts").json()
    assert listed["items"][0]["status"] == "draft"


def test_slug_is_unique(admin_client):
    first = create_post(admin_client, title="同名", slug="same")
    second = create_post(admin_client, title="同名", slug="same")
    assert first["slug"] == "same"
    assert second["slug"] == "same-2"


def test_update_publish_and_delete(admin_client):
    created = create_post(admin_client, title="待改", status="draft")
    post_id = created["id"]
    updated = admin_client.put(
        f"/api/admin/posts/{post_id}",
        json={"title": "改好了", "content_md": "新正文", "status": "published", "tags": "a,b"},
    )
    assert updated.status_code == 200
    detail = admin_client.get(f"/api/posts/{updated.json()['slug']}").json()
    assert detail["title"] == "改好了"
    assert detail["tags"] == ["a", "b"]

    assert admin_client.post(f"/api/admin/posts/{post_id}/status", json={"status": "draft"}).status_code == 200
    assert admin_client.post(f"/api/admin/posts/{post_id}/pin", json={"pinned": True}).status_code == 200
    assert admin_client.delete(f"/api/admin/posts/{post_id}").status_code == 200
    assert admin_client.get("/api/admin/posts").json()["total"] == 0


def test_pagination_and_tags(admin_client):
    for index in range(12):
        create_post(admin_client, title=f"文章 {index}", slug=f"post-{index}", tags=["批量"])

    first = admin_client.get("/api/posts?page=1").json()
    second = admin_client.get("/api/posts?page=2").json()
    assert first["total"] == 12
    assert len(first["items"]) == first["per_page"]
    assert second["items"]
    assert len(first["items"]) + len(second["items"]) == 12

    tags = admin_client.get("/api/tags").json()["items"]
    assert tags[0] == {"name": "批量", "count": 12}

    filtered = admin_client.get("/api/posts?tag=批量").json()
    assert filtered["total"] == 12
    assert admin_client.get("/api/posts?q=文章 3").json()["total"] == 1


def test_neighbours_work_for_same_second_posts(admin_client):
    first = create_post(admin_client, title="同秒一", slug="same-second-1", tags=["x"])
    second = create_post(admin_client, title="同秒二", slug="same-second-2", tags=["x"])
    one = admin_client.get(f"/api/posts/{first['slug']}").json()
    two = admin_client.get(f"/api/posts/{second['slug']}").json()
    assert one["neighbours"]["newer"]["slug"] == "same-second-2"
    assert two["neighbours"]["older"]["slug"] == "same-second-1"


def test_search_and_validation(admin_client):
    assert admin_client.post("/api/admin/posts", json={"title": ""}).status_code == 400
    assert admin_client.post("/api/admin/posts", json={"title": "x", "status": "weird"}).status_code == 400


def test_shell_pages_and_feeds(admin_client):
    created = create_post(admin_client, title="订阅我", content_md="正文")
    home = admin_client.get("/")
    assert home.status_code == 200
    assert "订阅我" not in home.text  # 文章列表由前端渲染

    post_page = admin_client.get(f"/post/{created['slug']}")
    assert post_page.status_code == 200
    assert "订阅我" in post_page.text  # meta 里预渲染标题

    rss = admin_client.get("/rss.xml")
    assert rss.status_code == 200 and "订阅我" in rss.text
    sitemap = admin_client.get("/sitemap.xml")
    assert "<urlset" in sitemap.text

    for path in ("/archive", "/tags", "/about"):
        page = admin_client.get(path)
        assert page.status_code == 200, path
        assert 'id="sidebar"' in page.text
    assert admin_client.get("/healthz").json()["status"] == "ok"
