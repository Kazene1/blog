"""数据库结构：按 user_version 顺序迁移，不再堆叠临时补丁。

规则：
- 迁移只追加，不修改历史条目；每条迁移一个 (version, sql) 元组。
- sql 为空字符串表示仅占位（方便将来重排）。
- 需要数据搬迁时用 Python 函数，不要用 sed 式字符串替换建表。
"""

from __future__ import annotations

MIGRATIONS: list[tuple[int, str]] = [
    (
        1,
        """
        CREATE TABLE settings (
            key   TEXT PRIMARY KEY,
            value TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE users (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
            password_hash TEXT NOT NULL,
            created_at    TEXT NOT NULL,
            last_login_at TEXT
        );

        CREATE TABLE sessions (
            token_hash TEXT PRIMARY KEY,
            user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            user_agent TEXT NOT NULL DEFAULT '',
            ip         TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX idx_sessions_expires ON sessions(expires_at);

        CREATE TABLE posts (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            title        TEXT NOT NULL,
            slug         TEXT NOT NULL UNIQUE,
            summary      TEXT NOT NULL DEFAULT '',
            content_md   TEXT NOT NULL DEFAULT '',
            status       TEXT NOT NULL DEFAULT 'draft'
                         CHECK (status IN ('draft', 'published')),
            pinned       INTEGER NOT NULL DEFAULT 0,
            cover        TEXT NOT NULL DEFAULT '',
            views        INTEGER NOT NULL DEFAULT 0,
            created_at   TEXT NOT NULL,
            updated_at   TEXT NOT NULL,
            published_at TEXT
        );
        CREATE INDEX idx_posts_status_published ON posts(status, published_at DESC);
        CREATE INDEX idx_posts_updated ON posts(updated_at DESC);

        CREATE TABLE post_tags (
            post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
            tag     TEXT NOT NULL COLLATE NOCASE,
            PRIMARY KEY (post_id, tag)
        );
        CREATE INDEX idx_post_tags_tag ON post_tags(tag, post_id);

        CREATE TABLE comments (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
            author     TEXT NOT NULL,
            email      TEXT NOT NULL DEFAULT '',
            website    TEXT NOT NULL DEFAULT '',
            content    TEXT NOT NULL,
            status     TEXT NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'approved', 'spam')),
            ip         TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        );
        CREATE INDEX idx_comments_post ON comments(post_id, status, created_at DESC);
        CREATE INDEX idx_comments_status ON comments(status, created_at DESC);

        CREATE TABLE media (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            filename    TEXT NOT NULL,
            stored_name TEXT NOT NULL UNIQUE,
            mime        TEXT NOT NULL,
            size        INTEGER NOT NULL,
            created_at  TEXT NOT NULL
        );
        CREATE INDEX idx_media_created ON media(created_at DESC);

        CREATE TABLE rate_events (
            bucket_key     TEXT NOT NULL,
            window_seconds INTEGER NOT NULL,
            slot           INTEGER NOT NULL,
            count          INTEGER NOT NULL DEFAULT 0,
            expires_at     REAL NOT NULL,
            PRIMARY KEY (bucket_key, window_seconds, slot)
        );
        CREATE INDEX idx_rate_events_expires ON rate_events(expires_at);
        """,
    ),
]

# 站点设置的默认值：缺省即生效，后台保存只覆盖用户改过的键。
DEFAULT_SETTINGS: dict[str, str] = {
    "site_title": "未命名博客",
    "site_subtitle": "记录与思考",
    "site_description": "一个安静、克制的个人博客。",
    "site_author": "",
    "site_language": "zh-CN",
    "site_avatar": "",
    "site_accent": "#0056b2",
    "footer_text": "",
    "icp_number": "",
    "social_github": "",
    "social_email": "",
    "posts_per_page": "10",
    "comments_enabled": "1",
    "comments_need_review": "0",
    "allow_guest_comments": "1",
}

# 前台可以读到的设置键（其余仅在后台可见）。
PUBLIC_SETTING_KEYS = {
    "site_title",
    "site_subtitle",
    "site_description",
    "site_author",
    "site_language",
    "site_avatar",
    "site_accent",
    "footer_text",
    "icp_number",
    "social_github",
    "social_email",
    "posts_per_page",
    "comments_enabled",
}
