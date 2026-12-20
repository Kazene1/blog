/* 极简响应式容器：只保存全局只读数据（站点设置、标签列表）。

   页面不直接改 state，只能通过 set()，订阅者（chrome、面板）统一刷新。 */

export function createStore(initial = {}) {
  let state = { ...initial };
  const listeners = new Set();

  return {
    get() { return state; },
    get key() { return state; },
    set(patch) {
      state = { ...state, ...patch };
      listeners.forEach((listener) => listener(state));
    },
    subscribe(listener) {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
  };
}
