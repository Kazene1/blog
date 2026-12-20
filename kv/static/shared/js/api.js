/* HTTP 客户端：统一 JSON 解析、错误类型与查询串拼装。

   后端错误格式固定为 { detail, code }，这里把 code 带到 ApiError 上，
   页面据此做分支（例如 401 跳登录、429 显示倒计时）而不是解析文案。 */

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'http_error', payload = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.payload = payload;
  }

  get isAuth() { return this.status === 401; }
  get isForbidden() { return this.status === 403; }
  get isRateLimited() { return this.status === 429; }
  get retryAfter() { return Number(this.payload && this.payload.retry_after) || 0; }
}

/** 构造请求函数；baseUrl 便于测试时指向别的地址。 */
export function createApi({ baseUrl = '', fetchImpl = globalThis.fetch.bind(globalThis) } = {}) {
  async function request(path, { method = 'GET', body, headers = {}, signal } = {}) {
    const init = { method, credentials: 'same-origin', headers: { ...headers }, signal };
    if (body !== undefined && body !== null) {
      if (body instanceof FormData) {
        init.body = body;
      } else {
        init.headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
    }

    let response;
    try {
      response = await fetchImpl(baseUrl + path, init);
    } catch (error) {
      throw new ApiError('网络异常，请稍后再试', { status: 0, code: 'network_error' });
    }

    const text = await response.text();
    let payload = null;
    if (text) {
      try { payload = JSON.parse(text); } catch (error) { payload = null; }
    }

    if (!response.ok) {
      const detail = payload && payload.detail;
      const message = typeof detail === 'string'
        ? detail
        : `请求失败（${response.status}）`;
      throw new ApiError(message, {
        status: response.status,
        code: (payload && payload.code) || 'http_error',
        payload,
      });
    }
    return payload;
  }

  return {
    get: (path, options) => request(path, { ...options, method: 'GET' }),
    post: (path, body, options) => request(path, { ...options, method: 'POST', body }),
    put: (path, body, options) => request(path, { ...options, method: 'PUT', body }),
    delete: (path, options) => request(path, { ...options, method: 'DELETE' }),
    request,
  };
}
