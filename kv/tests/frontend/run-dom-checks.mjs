/* 依次对每个页面跑一次 DOM 冒烟检查（每页一个子进程）。
   用法：node tests/frontend/run-dom-checks.mjs http://127.0.0.1:8080 */

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const base = process.argv[2] || 'http://127.0.0.1:8080';
const here = path.dirname(fileURLToPath(import.meta.url));
const staticRoot = path.resolve(here, '../../static');

const pages = [
  '/',
  '/post/为什么我又重写了一遍博客',
  '/archive',
  '/tags',
  '/about',
  '/admin/',
];

function run(page) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', path.join(here, 'register.mjs'), path.join(here, 'dom-check.mjs'), base, page], {
      env: { ...process.env, KV_STATIC_ROOT: staticRoot },
      stdio: 'inherit',
    });
    child.on('exit', (code) => resolve({ page, code }));
  });
}

const results = [];
for (const page of pages) {
  results.push(await run(page));
}

const failed = results.filter((result) => result.code !== 0);
console.log(`\n${results.length - failed.length}/${results.length} 页面通过`);
if (failed.length) {
  failed.forEach((result) => console.error(`失败：${result.page}`));
  process.exit(1);
}
