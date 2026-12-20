/* 纯格式化函数：不碰 DOM，可直接用 node --test 覆盖。 */

export function parseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** 2026 年 12 月 20 日 */
export function formatDate(value) {
  const date = parseDate(value);
  if (!date) return '';
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

/** 2026-12-20 */
export function formatIso(value) {
  const date = parseDate(value);
  if (!date) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** { year: '2026', month: '12 月', day: '20' } */
export function formatParts(value) {
  const date = parseDate(value);
  if (!date) return { year: '', month: '', day: '' };
  return {
    year: String(date.getFullYear()),
    month: `${String(date.getMonth() + 1).padStart(2, '0')} 月`,
    day: String(date.getDate()).padStart(2, '0'),
  };
}

/** 1.2 KB / 3.4 MB */
export function formatBytes(size) {
  const value = Number(size) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

/** URL 查询串：空值自动跳过。 */
export function buildQuery(params) {
  const search = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    search.set(key, String(value));
  });
  const text = search.toString();
  return text ? `?${text}` : '';
}
