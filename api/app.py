from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from pathlib import Path
import sqlite3, os, secrets, hashlib, hmac

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get('BLOG_DATA', ROOT / 'data'))
DATA.mkdir(parents=True, exist_ok=True)
DB = DATA / 'blog.sqlite3'
app = FastAPI(title='Quiet Ink Blog API', docs_url=None, redoc_url=None)

def db():
    conn = sqlite3.connect(DB)
    conn.row_factory = sqlite3.Row
    conn.execute('''CREATE TABLE IF NOT EXISTS articles (id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', published INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)''')
    return conn

class Article(BaseModel):
    title: str
    body: str = ''
    published: bool = False

@app.get('/api/health')
def health():
    with db() as c: c.execute('SELECT 1')
    return {'ok': True, 'database': 'sqlite'}

@app.get('/api/articles')
def articles():
    with db() as c:
        rows = c.execute('SELECT id,title,body,published,created_at FROM articles WHERE published=1 ORDER BY id DESC').fetchall()
        return [dict(r) for r in rows]

@app.post('/api/admin/articles')
def create_article(item: Article, x_admin_token: str = ''):
    token_file = DATA / 'admin.token'
    try: expected = token_file.read_text().strip()
    except OSError: raise HTTPException(503, 'Admin token not initialized')
    if not hmac.compare_digest(x_admin_token, expected): raise HTTPException(401, 'Unauthorized')
    with db() as c:
        cur = c.execute('INSERT INTO articles(title,body,published) VALUES(?,?,?)', (item.title, item.body, int(item.published)))
        return {'id': cur.lastrowid, 'ok': True}

