#!/usr/bin/env node
/* 静态检查全部线上 KVM 页面（含 @use 文件），不生成产物。 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verify } from '../kvm.js';
import { loadResolved } from './kvmc.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP_DIR = path.join(ROOT, 'apps');
const pages = (await fs.readdir(APP_DIR)).filter((name) => name.endsWith('.kvm')).sort();
if (pages.length === 0) {
  console.error('没有找到 apps/*.kvm 页面');
  process.exit(1);
}

let failures = 0;
for (const page of pages) {
  const file = path.join(APP_DIR, page);
  try {
    const source = await loadResolved(file);
    const result = verify(source, page);
    if (result.ok) {
      console.log(`✓ ${page}`);
      continue;
    }
    failures++;
    for (const error of result.errors) {
      console.error(`✗ ${page}:${error.line}:${error.col} ${error.msg}`);
    }
  } catch (error) {
    failures++;
    console.error(`✗ ${page}: ${error.message}`);
  }
}
if (failures) process.exit(1);
console.log(`页面检查通过：${pages.length} 个 KVM 应用`);
