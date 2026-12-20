/* 构建：编译 apps/*.kvm → dist/*.html（原生产物），并做 .kvm 往返预检。 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileFile, loadResolved } from './kvmc.mjs';
import { verify } from '../kvm.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APPS = path.join(ROOT, 'apps');
const DIST = path.join(ROOT, 'dist');

const names = (await fs.readdir(APPS)).filter((n) => n.endsWith('.kvm')).sort();
if (!names.length) {
  console.error('apps/ 里没有 .kvm 应用');
  process.exit(1);
}

let ok = 0;
for (const n of names) {
  const src = await loadResolved(path.join(APPS, n));
  const check = verify(src, n);
  if (!check.ok) {
    console.error(`✗ 预检失败 ${n}:`);
    for (const e of check.errors) console.error(`    ${n}:${e.line}:${e.col} ${e.msg}`);
    process.exitCode = 1;
    continue;
  }
  const r = await compileFile(path.join(APPS, n), DIST);
  ok++;
  console.log(`✓ ${n} → ${path.relative(ROOT, r.outPath)} (${Buffer.byteLength(r.html)} B)`);
}
console.log(`\n构建完成：${ok}/${names.length} 个应用 → dist/（原生 html/css/js 单文件）`);
console.log('提示：dist/ 是“翻译出口”，站点本身仍然只运行 .kvm + kvm 虚拟机。');
