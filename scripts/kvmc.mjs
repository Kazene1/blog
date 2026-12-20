/* kvmc —— KVM_LC 编译器：把 .kvm 翻译成原生单文件 HTML
 * 用法：
 *   node scripts/kvmc.mjs apps/counter.kvm            # → dist/counter.html
 *   node scripts/kvmc.mjs apps/*.kvm -o out/          # 指定输出目录
 *   node scripts/kvmc.mjs apps/counter.kvm --stdout   # 直接打印
 * 产物是纯原生 html/css/js —— 不需要虚拟机也能打开（出口形态）；
 * 站点运行时仍然强制走 kvm 虚拟机（服务器不提供 dist/）。
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { translate, assemble, resolveUses, KvmError } from '../kvm.js';

/** 读取 .kvm 页面并解析其 @use（.kvs / .kvl 与页面同目录）。 */
export async function loadResolved(srcPath) {
  const raw = await fs.readFile(srcPath, 'utf8');
  const dir = path.dirname(srcPath);
  return resolveUses(raw, {
    sourceName: path.basename(srcPath),
    read: async (name) => fs.readFile(path.join(dir, name), 'utf8'),
  });
}

export async function compileFile(srcPath, outDir) {
  const source = await loadResolved(srcPath);
  const name = path.basename(srcPath, '.kvm');
  const triple = translate(source, { sourceName: path.basename(srcPath) });
  const html = assemble(triple);
  if (outDir) {
    await fs.mkdir(outDir, { recursive: true });
    const outPath = path.join(outDir, `${name}.html`);
    await fs.writeFile(outPath, html, 'utf8');
    return { outPath, triple, html };
  }
  return { triple, html };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname;
if (isMain) {
  const args = process.argv.slice(2);
  const stdout = args.includes('--stdout');
  const oIdx = args.indexOf('-o');
  const outDir = oIdx >= 0 ? args[oIdx + 1] : 'dist';
  const files = args.filter((a, i) => !a.startsWith('-') && i !== oIdx + 1);
  if (!files.length) {
    console.error('用法: node scripts/kvmc.mjs <a.kvm> [b.kvm ...] [-o 目录] [--stdout]');
    process.exit(2);
  }
  let failed = 0;
  for (const f of files) {
    try {
      const r = await compileFile(f, stdout ? null : outDir);
      if (stdout) {
        process.stdout.write(r.html);
      } else {
        const bytes = Buffer.byteLength(r.html);
        console.log(`✓ ${f} → ${r.outPath}  (${bytes} B · html ${r.triple.html.length} + css ${r.triple.css.length} + js ${r.triple.js.length})`);
      }
    } catch (err) {
      failed++;
      if (err instanceof KvmError) console.error(`✗ ${f}\n  ${err.message}`);
      else console.error(`✗ ${f}\n  ${err && err.stack || err}`);
    }
  }
  process.exit(failed ? 1 : 0);
}
