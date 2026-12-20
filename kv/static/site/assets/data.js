/* 数据访问：把 API 细节收在一处，页面只调语义化方法。

   site / tags / recent 做 60 秒缓存（同一页面里面板与正文会重复需要），
   文章列表与详情始终实时请求。 */

export function createData(api) {
  const cache = new Map();
  const TTL = 60_000;

  async function cached(key, loader) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL) return hit.value;
    const value = await loader();
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  return {
    site: () => cached('site', async () => (await api.get('/api/site')).site),
    tags: () => cached('tags', async () => (await api.get('/api/tags')).items || []),
    recent: (limit = 5) => cached(`recent:${limit}`, async () => {
      const data = await api.get('/api/posts?page=1');
      return data.items.slice(0, limit);
    }),
    posts: (params) => api.get(`/api/posts${params}`),
    post: (slug) => api.get(`/api/posts/${encodeURIComponent(slug)}`),
    submitComment: (payload) => api.post('/api/comments', payload),
    clear: () => cache.clear(),
  };
}
