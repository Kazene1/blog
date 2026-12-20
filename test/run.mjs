/* KVM_LC 测试套件：node test/run.mjs （零依赖，node:assert） */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

import {
  parse, verify, translate, assemble, createRuntime, mount, boot, routePage,
  resolveUses, faults, safeUrl, CAPS, CAPS_PRELUDE_SRC, CAP_GATE, isBuiltin,
  KvmError, VERSION, DEFAULT_PAGE, TAGS, SKIN_PROPS,
} from '../kvm.js';
import { makeDoc, walk, findText, findTag, findTags } from './fakedom.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.log(`  ✗ ${name}`);
    console.log(`      ${String(err && err.message || err).split('\n')[0]}`);
  }
}
async function testAsync(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.log(`  ✗ ${name}`);
    console.log(`      ${String(err && err.message || err).split('\n')[0]}`);
  }
}

const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');
const hooks = { log() {}, toast() {}, title() {}, goto() {} };

/* ================================================================ 词法/语法 */
console.log('\n[1] 分段与词法');

test('@page 解析（名字 + title，单行无需 @done）', () => {
  const p = parse('@page home title="主页"\n', 'a.kvm');
  assert.equal(p.page.name, 'home');
  assert.equal(p.page.title, '主页');
});

test('缺 @done 报错并指向段落起始行', () => {
  assert.throws(() => parse('@skin\n  box pad=1\n', 'a.kvm'), (e) => e instanceof KvmError && e.line === 1 && /@done/.test(e.msg));
});

test('未知段落标记报错', () => {
  assert.throws(() => parse('@style\n@done\n', 'a.kvm'), (e) => e instanceof KvmError && /@page/.test(e.msg));
});

test('mind 分词：关键字 / 运算符 / 字符串', () => {
  const src = 'state x = 1\nfn f(a) {\n  if a is not 2 { return "hi" }\n}\n';
  const p = parse(`@mind\n${src}@done\n`, 'a.kvm');
  assert.equal(p.states.length, 1);
  assert.equal(p.fns.length, 1);
  assert.deepEqual(p.fns[0].params, ['a']);
});

console.log('\n[2] @body 结构');

test('缩进树 + 属性 + 文本插值', () => {
  const p = parse(`
@body
  col cls=wrap
    title lvl=2 "你好 {{ name }}"
    btn on:tap=go "走"
@done
@mind
  state name = "KVM"
  fn go { name = "clicked" }
@done
`, 'a.kvm');
  const col = p.body.children[0];
  assert.equal(col.kind, 'el');
  assert.equal(col.tag, 'col');
  assert.equal(col.children.length, 2);
  assert.equal(col.children[0].tag, 'title');
  assert.equal(col.children[0].text.length, 2);
  assert.equal(col.children[0].text[1].expr.k, 'ident');
});

test('原生标签被拒绝（div/h1/input…）', () => {
  for (const tag of ['div', 'h1', 'input', 'span']) {
    assert.throws(
      () => parse(`@body\n  ${tag} "x"\n@done\n`, 'a.kvm'),
      (e) => e instanceof KvmError && /不认原生标签/.test(e.msg),
      tag,
    );
  }
});

test('手写 stage 被拒绝', () => {
  assert.throws(() => parse('@body\n  stage "x"\n@done\n', 'a.kvm'), /虚拟机自动注入/);
});

test('未知属性 / 未知事件被拒绝', () => {
  assert.throws(() => parse('@body\n  box onclick=x\n@done\n', 'a.kvm'), /未知属性/);
  assert.throws(() => parse('@body\n  btn on:dblclick=f\n@done\n', 'a.kvm'), /未知事件/);
});

test('bind 只能用在 field/area/check', () => {
  assert.throws(() => parse('@body\n  box bind=x\n@done\n', 'a.kvm'), /bind 只能用在/);
});

test('元素不能同时有文本和子节点', () => {
  assert.throws(() => parse('@body\n  box "hi"\n    txt "x"\n@done\n', 'a.kvm'), /不能同时写/);
});

test('when / else 配对校验', () => {
  assert.throws(() => parse('@body\n  txt "a"\n  else\n    txt "b"\n@done\n', 'a.kvm'), /else 必须紧跟/);
  const p = parse('@body\n  when true\n    txt "y"\n  else\n    txt "n"\n@done\n', 'a.kvm');
  assert.ok(p.body.children[0].else);
});

test('for 语法：var / var, idx in expr', () => {
  const p = parse('@body\n  for it, i in items\n    txt "{{ it }}"\n@done\n@mind\n  state items = []\n@done\n', 'a.kvm');
  const f = p.body.children[0];
  assert.equal(f.kind, 'for');
  assert.equal(f.varName, 'it');
  assert.equal(f.idxName, 'i');
});

test('Tab 缩进被拒绝', () => {
  assert.throws(() => parse('@body\n\tbox\n@done\n', 'a.kvm'), /空格缩进/);
});

console.log('\n[3] @skin 样式');

test('自有属性 → 原生 CSS（含 px 规则）', () => {
  const p = parse('@skin\n  box.card pad=12 size=1.5rem bg=#ff0000 weight=700\n@done\n', 'a.kvm');
  const css = p.css;
  assert.ok(css.includes('.kvm-box.card{'));
  assert.ok(css.includes('padding:12px'));
  assert.ok(css.includes('font-size:1.5rem'));
  assert.ok(css.includes('background-color:#ff0000'));
  assert.ok(css.includes('font-weight:700'));
});

test('带空格的值必须加引号；后代选择器可用', () => {
  const p = parse('@skin\n  box.card shadow="0 2px 8px #0008"\n  .a btn bg=#000\n@done\n', 'a.kvm');
  assert.ok(p.css.includes('box-shadow:0 2px 8px #0008'));
  assert.ok(p.css.includes('.a .kvm-btn{'));
});

test('未知属性 / 原生选择器被拒绝', () => {
  assert.throws(() => parse('@skin\n  box color=red\n@done\n', 'a.kvm'), /未知样式属性/);
  assert.throws(() => parse('@skin\n  div pad=1\n@done\n', 'a.kvm'), /不认原生标签/);
});

test('flow / border / rotate 特殊值', () => {
  const p = parse('@skin\n  col flow=col border=2 rotate=15\n@done\n', 'a.kvm');
  assert.ok(p.css.includes('flex-direction:column'));
  assert.ok(p.css.includes('border:2px solid currentColor'));
  assert.ok(p.css.includes('transform:rotate(15deg)'));
});

/* ================================================================ 解释器 */
console.log('\n[4] 解释器（@mind 执行）');

function rt(src) {
  return createRuntime(parse(src, 't.kvm'), hooks);
}

test('状态读写与动作调用', () => {
  const r = rt('@mind\n  state n = 0\n  fn add { n = n + 2 }\n@done\n');
  assert.equal(r.get('n'), 0);
  r.call('add');
  r.call('add');
  assert.equal(r.get('n'), 4);
});

test('运算优先级 / is / and or not', () => {
  const r = rt(`@mind
  state a = 0
  fn t1 { return 2 + 3 * 4 }
  fn t2 { return (2 + 3) * 4 }
  fn t3 { return 1 is 1 }
  fn t4 { return 1 isnt 2 }
  fn t5 { return not false and true }
  fn t6 { return 1 > 2 or 3 >= 3 }
  fn t7 { return "a" + 1 + true }
@done
`);
  assert.equal(r.call('t1'), 14);
  assert.equal(r.call('t2'), 20);
  assert.equal(r.call('t3'), true);
  assert.equal(r.call('t4'), true);
  assert.equal(r.call('t5'), true);
  assert.equal(r.call('t6'), true);
  assert.equal(r.call('t7'), 'a1true');
});

test('if / else / 提前 return', () => {
  const r = rt(`@mind
  state x = 5
  fn grade {
    if x >= 10 { return "big" }
    else if x >= 5 { return "mid" }
    return "small"
  }
  fn none { return }
@done
`);
  assert.equal(r.call('grade'), 'mid');
  r.set('x', 99);
  assert.equal(r.call('grade'), 'big');
  assert.equal(r.call('none'), null);
});

test('for + idx + 累加', () => {
  const r = rt(`@mind
  state xs = [1, 2, 3]
  fn sum {
    let s = 0
    for v, i in xs { s = s + v * (i + 1) }
    return s
  }
@done
`);
  assert.equal(r.call('sum'), 1 * 1 + 2 * 2 + 3 * 3);
});

test('数组/对象字面量、下标与字段', () => {
  const r = rt(`@mind
  state u = { name: "a", tags: ["x"] }
  fn peek { return u.tags[0] + "/" + u.name }
@done
`);
  assert.equal(r.call('peek'), 'x/a');
});

test('路径赋值 copy-on-write（改字段 → 根状态换新引用）', () => {
  const r = rt(`@mind
  state u = { name: "old" }
  fn rename { u.name = "new" }
@done
`);
  const before = r.get('u');
  r.call('rename');
  const after = r.get('u');
  assert.equal(after.name, 'new');
  assert.notEqual(before, after);
  assert.equal(before.name, 'old');
});

test('复合赋值 += 与路径 +=', () => {
  const r = rt(`@mind
  state n = 10
  state u = { score: 1 }
  fn bump { n += 5 }
  fn score { u.score += 2 }
@done
`);
  r.call('bump');
  r.call('score');
  assert.equal(r.get('n'), 15);
  assert.equal(r.get('u').score, 3);
});

test('内建函数：len/push/remove/join/upper/range/str', () => {
  const r = rt(`@mind
  state a = [1, 2]
  fn t1 { return len(a) }
  fn t2 { return len(push(a, 3)) }
  fn t3 { return len(a) }
  fn t4 { return join(push(a, 9), "-") }
  fn t5 { return upper("hi") + trim("  x  ") }
  fn t6 { return len(range(0, 5)) }
  fn t7 { return str(42) + num("3") }
@done
`);
  assert.equal(r.call('t1'), 2);
  assert.equal(r.call('t2'), 3);
  assert.equal(r.call('t3'), 2); // push 不改原数组
  assert.equal(r.call('t4'), '1-2-9');
  assert.equal(r.call('t5'), 'HIx');
  assert.equal(r.call('t6'), 5);
  assert.equal(r.call('t7'), '423');
});

test('remove 返回新数组', () => {
  const r = rt('@mind\n  state a = [1, 2, 3]\n  fn rm { a = remove(a, 1) }\n@done\n');
  r.call('rm');
  assert.deepEqual(r.get('a'), [1, 3]);
});

test('title / toast 走注入钩子', () => {
  let t = ''; let s = '';
  const r = createRuntime(parse('@mind\n  state x = 1\n  fn go {\n    title("页面" + str(x))\n    toast("嗨")\n  }\n@done\n', 't.kvm'), {
    ...hooks,
    title: (v) => { t = v; },
    toast: (v) => { s = v; },
  });
  r.call('go');
  assert.equal(t, '页面1');
  assert.equal(s, '嗨');
});

test('未定义名字 / 未定义函数报错（编译期静态拦截）', () => {
  assert.throws(() => rt('@mind\n  state x = 1\n  fn f { return y }\n@done\n'), /未定义的名字 y/);
  assert.throws(() => rt('@mind\n  state x = 1\n  fn f { return nope() }\n@done\n'), /未定义的函数 nope/);
});

test('递归深度与步数护栏', () => {
  const r = rt('@mind\n  state x = 1\n  fn loop { return loop() }\n@done\n');
  assert.throws(() => r.call('loop'), /100|递归|层数/);
});

test('verify 永不抛异常', () => {
  const bad = verify('@body\n  div\n@done\n', 'x.kvm');
  assert.equal(bad.ok, false);
  assert.ok(bad.errors[0].line >= 1);
  assert.equal(verify('@body\n  txt "ok"\n@done\n', 'x.kvm').ok, true);
});

/* ================================================================ 渲染器 */
console.log('\n[5] 自研渲染器（fake DOM）');

const COUNTER = read('apps/counter.kvm');
const TODO_RAW = read('apps/todo.kvm');
const GUIDE = read('apps/guide.kvm');
/* todo 是三后缀拆分示范：.kvm 结构 + @use .kvs 样式 + .kvl 逻辑 */
const TODO = await resolveUses(TODO_RAW, { read: async (n) => read('apps/' + n) });

test('mount counter：创建原生节点 + 注入样式', () => {
  const doc = makeDoc();
  const root = doc.createElement('div');
  const h = mount(COUNTER, root, { document: doc, hooks });
  assert.ok(findTag(root, 'h1'));
  assert.ok(findTag(root, 'button'));
  assert.ok(doc.head.childNodes.some((n) => n.tagName === 'style'));
  assert.equal(h.get('count'), 0);
  assert.equal(doc.title, 'KVM_LC · 计数器');
  h.dispose();
  assert.ok(!doc.head.childNodes.some((n) => n.tagName === 'style'));
  assert.equal(root.childNodes.length, 0);
});

test('事件：点击按钮 → 状态与文本同步更新', () => {
  const doc = makeDoc();
  const root = doc.createElement('div');
  const h = mount(COUNTER, root, { document: doc, hooks });
  const btns = findTags(root, 'button');
  const inc = btns.find((b) => b.textContent === '加一');
  const dec = btns.find((b) => b.textContent === '减一');
  assert.ok(inc, '找到加一按钮');
  inc.fire('click');
  inc.fire('click');
  inc.fire('click');
  assert.equal(h.get('count'), 3);
  const countEl = findText(root, '3');
  assert.ok(countEl, '计数文本已更新为 3');
  dec.fire('click');
  assert.equal(h.get('count'), 2);
  /* 归零 */
  btns.find((b) => b.textContent === '归零').fire('click');
  assert.equal(h.get('count'), 0);
  h.dispose();
});

test('when / else 分支切换', () => {
  const doc = makeDoc();
  const root = doc.createElement('div');
  const h = mount(COUNTER, root, { document: doc, hooks });
  assert.ok(findText(root, 'when 分支') === null, '初始不到 10，else 文案在');
  assert.ok(findText(root, '继续点'), 'else 分支渲染了');
  h.set('count', 10);
  assert.ok(findText(root, '已经到 10'), 'then 分支渲染了');
  assert.ok(findText(root, '继续点') === null, 'else 分支已移除');
  h.set('count', -1);
  assert.ok(findText(root, '负数了'), '第二个 when 生效');
  h.dispose();
});

test('bind 双向绑定：输入 → 状态 → 文案', () => {
  const doc = makeDoc();
  const root = doc.createElement('div');
  const h = mount(COUNTER, root, { document: doc, hooks });
  const field = findTags(root, 'input').find((i) => i.getAttribute('placeholder') === '写下你的名字');
  assert.ok(field, '找到绑定输入框');
  field.value = 'Ada';
  field.fire('input');
  assert.equal(h.get('who'), 'Ada');
  assert.ok(findText(root, '「Ada」'), 'greet() 文案更新');
  /* 程序改状态 → 输入框回写 */
  h.set('who', 'Bob');
  assert.equal(field.value, 'Bob');
  h.dispose();
});

test('check 双向绑定 + toast 钩子（guide）', () => {
  const doc = makeDoc();
  const root = doc.createElement('div');
  const toasts = [];
  const h = mount(GUIDE, root, { document: doc, hooks: { ...hooks, toast: (m) => toasts.push(m) } });
  const chk = findTag(root, 'input');
  assert.equal(chk.getAttribute('type'), 'checkbox');
  const goBtn = findTags(root, 'button').find((b) => b.textContent === '提交看看');
  goBtn.fire('click');
  assert.equal(toasts[0], '请先勾选「我已阅读指南」');
  chk.checked = true;
  chk.fire('change');
  assert.equal(h.get('agree'), true);
  const area = findTag(root, 'textarea');
  area.value = '备注内容';
  area.fire('input');
  goBtn.fire('click');
  assert.equal(toasts[1], '收到：备注内容');
  h.dispose();
});

test('todo：add / toggle / del 驱动 for 列表重建', () => {
  const doc = makeDoc();
  const root = doc.createElement('div');
  const toasts = [];
  const h = mount(TODO, root, { document: doc, hooks: { ...hooks, toast: (m) => toasts.push(m) } });
  const field = findTags(root, 'input').find((i) => i.getAttribute('placeholder') === '要做什么？');
  const addBtn = findTags(root, 'button').find((b) => b.textContent === '加入');

  field.value = '写测试';
  field.fire('input');
  addBtn.fire('click');
  assert.equal(h.get('items').length, 1);
  assert.equal(h.get('draft'), '');
  assert.ok(findText(root, '写测试'), '列表出现任务');

  field.value = '写文档';
  field.fire('input');
  addBtn.fire('click');
  assert.equal(h.get('items').length, 2);
  assert.equal(findTags(root, 'li').length, 2, 'for 重建了两个 item');

  h.call('toggle', 0);
  assert.equal(h.get('items')[0].done, true);
  assert.ok(findText(root, '恢复'), 'done 分支按钮出现');

  h.call('del', 1);
  assert.equal(h.get('items').length, 1);
  assert.equal(findTags(root, 'li').length, 1);

  /* 空列表 else 分支 */
  h.call('del', 0);
  assert.equal(h.get('items').length, 0);
  assert.ok(findText(root, '还没有任务'), '空态分支出现');
  h.dispose();
});

test('dispose 后效果全部销毁、无残留节点', () => {
  const doc = makeDoc();
  const root = doc.createElement('div');
  const h = mount(COUNTER, root, { document: doc, hooks });
  h.dispose();
  assert.equal(root.childNodes.length, 0);
  /* dispose 后状态表已清空：再访问会得到明确报错而不是幽灵更新 */
  assert.throws(() => h.set('count', 77), /状态 count 不存在/);
  assert.equal(root.childNodes.length, 0);
});

/* ============================================================ 三后缀与 @use */
console.log('\n[6] 三后缀体系与 @use 拆分（.kvm/.kvs/.kvl 替身 html/css/js）');

await testAsync('@use 解析：.kvs → @skin、.kvl → @mind，按序合并', async () => {
  const files = {
    'base.kvs': 'box pad=7\nbtn bg=#123456',
    'logic.kvl': 'state x = 4\nfn inc { x = x + 1 }',
    'page.kvm': '@page p\n@use base.kvs\n@use logic.kvl\n@body\n  box "hi {{ x }}"\n@done\n',
  };
  const resolved = await resolveUses(files['page.kvm'], { read: async (n) => files[n] });
  const p = parse(resolved, 'page.kvm');
  assert.ok(p.css.includes('padding:7px'), '.kvs 内容进了 CSS');
  assert.ok(p.css.includes('background-color:#123456'));
  assert.equal(p.states[0].name, 'x', '.kvl 内容进了逻辑');
  assert.equal(p.body.children[0].tag, 'box');
});

await testAsync('@use 链式引入与循环检测', async () => {
  const files = {
    'a.kvs': 'box pad=1',
    'b.kvs': '@use a.kvs\ntxt fg=#fff',
    'loop.kvs': '@use loop.kvs\nbox pad=2',
  };
  const ok = await resolveUses('@use b.kvs\n@body\n  txt "x"\n@done\n', { read: async (n) => files[n] });
  assert.ok(ok.includes('@skin') && ok.includes('padding:1px') === false, '外层已包段落');
  const p = parse(ok, 't.kvm');
  assert.ok(p.css.includes('padding:1px'), '链式引入的 a.kvs 也合并了');
  const loopErr = await resolveUses('@use loop.kvs\n@body\n  txt "x"\n@done\n', { read: async (n) => files[n] }).catch((e) => e);
  assert.ok(loopErr instanceof KvmError && /循环引入/.test(loopErr.msg), '循环引入被拒绝');
});

test('未解析的 @use 直接 parse → 明确指引', () => {
  assert.throws(() => parse('@use a.kvs\n@body\n  txt "x"\n@done\n', 'x.kvm'), /resolveUses/);
});

await testAsync('@use 只认 .kvs/.kvl 后缀', async () => {
  const err = await resolveUses('@use evil.js\n@body\n  txt "x"\n@done\n', { read: async () => '' }).catch((e) => e);
  assert.ok(err instanceof KvmError && /只能引入 \.kvs/.test(err.msg));
});

test('todo.kvm 拆分后仍是合法页面（结构在 .kvm）', () => {
  const p = parse(TODO, 'todo.kvm');
  assert.equal(p.page.name, 'todo');
  assert.ok(p.css.includes('.kvm-box.card'), '样式来自 todo.kvs');
  assert.ok(p.states.some((s) => s.name === 'items'), '逻辑来自 todo.kvl');
});

/* ================================================================ 故障内核 */
console.log('\n[7] 故障内核：写得烂也兜底（隔离 / 熔断 / 配额 / 清扫）');

test('事件处理器运行期出错 → 隔离，页面继续可用', () => {
  faults.reset();
  const doc = makeDoc();
  const root = doc.createElement('div');
  const src = `@page t
@body
  btn on:tap=boom "炸"
  btn on:tap=ok "好"
  txt "{{ n }}"
@done
@mind
  state n = 0
  state nul = null
  fn boom { return nul.field }
  fn ok { n = n + 1 }
@done
`;
  const h = mount(src, root, { document: doc, hooks });
  const [b1, b2] = findTags(root, 'button');
  b1.fire('click');
  b1.fire('click');
  assert.ok(faults.count >= 2, '故障被记录');
  assert.ok(faults.snapshot().entries.some((e) => /事件处理出错/.test(e.msg)), '错误被隔离上报');
  assert.equal(h.get('n'), 0, '坏处理器没有污染状态');
  b2.fire('click');
  assert.equal(h.get('n'), 1, '好处理器照常工作');
  h.dispose();
  faults.reset();
});

await testAsync('依赖自我触发（写得烂的绑定）→ 更新风暴熔断，页面活着', async () => {
  faults.reset();
  const doc = makeDoc();
  const root = doc.createElement('div');
  const src = `@page t
@body
  txt "{{ churn() }}"
  btn on:tap=step "步进"
@done
@mind
  state n = 0
  fn churn {
    n = n + 1
    return n
  }
  fn step { n = n + 100 }
@done
`;
  const h = mount(src, root, { document: doc, hooks });
  const btn = findTags(root, 'button')[0];
  await new Promise((r) => setTimeout(r, 20)); // 等微任务 flush 走完熔断
  assert.ok(faults.snapshot().entries.some((e) => /更新风暴已熔断/.test(e.msg)), '风暴被熔断：' + JSON.stringify(faults.snapshot().entries.slice(-2)));
  const n = h.get('n');
  assert.ok(n > 0 && n < 5000, `n 被限制在熔断范围内（实际 ${n}）`);
  btn.fire('click');
  assert.equal(h.get('n'), n + 100, '熔断后页面事件继续响应');
  h.dispose();
  faults.reset();
});

test('效果配额：超过 maxEffects 受控拒绝（不是浏览器崩溃）', () => {
  faults.reset();
  const doc = makeDoc();
  const root = doc.createElement('div');
  assert.throws(() => mount(COUNTER, root, { document: doc, hooks, maxEffects: 2 }), /配额/);
  faults.reset();
});

test('stats / sweep：运行期账本与泄漏清扫', () => {
  const doc = makeDoc();
  const root = doc.createElement('div');
  const h = mount(TODO, root, { document: doc, hooks });
  h.set('draft', '写点什么'); // 触发一次响应式 flush，账本里应有记录
  const s = h.stats();
  assert.ok(s.effectsAlive >= 4, `effectsAlive=${s.effectsAlive}`);
  assert.ok(s.domNodes > 10, `domNodes=${s.domNodes}`);
  assert.equal(s.states, 2);
  assert.ok(s.flushes >= 1);
  assert.ok(s.elementsCreated >= 10, `elementsCreated=${s.elementsCreated}`);
  const reclaimed = h.sweep();
  assert.ok(Number.isInteger(reclaimed) && reclaimed >= 0, 'sweep 返回回收数');
  h.dispose();
  const s2 = h.stats();
  assert.equal(s2.effectsAlive, 0, 'dispose 后效果全部回收');
  assert.equal(s2.scopes, 0, 'dispose 后作用域全部回收');
  assert.equal(s2.domNodes, 0, 'dispose 后节点计数归零');
  assert.ok(Array.isArray(h.faults().entries), '故障快照可查');
});

await testAsync('定时器 after / every：延迟与节拍执行，dispose 全部清理', async () => {
  const doc = makeDoc();
  const root = doc.createElement('div');
  let beats = 0;
  const src = `@page t
@body
  txt "{{ n }}"
@done
@mind
  state n = 0
  after 10 {
    n = 1
  }
  every 5 {
    beat()
  }
  fn beat { toast("滴") }
@done
`;
  const h = mount(src, root, { document: doc, hooks: { ...hooks, toast: () => { beats++; } } });
  assert.equal(h.get('n'), 0, '时间未到');
  assert.equal(beats, 0, '节拍未开始');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(h.get('n'), 1, 'after 触发了一次');
  assert.ok(beats >= 3, `every 在跳（beats=${beats}）`);
  assert.ok(h.stats().timers >= 2, '定时器已登记');
  const t1 = beats;
  h.dispose();
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(beats, t1, 'dispose 后定时器不再执行');
});

await testAsync('定时器连错 5 次 → 熔断停止（写得烂也不拖垮页面）', async () => {
  faults.reset();
  const doc = makeDoc();
  const root = doc.createElement('div');
  const src = `@page t
@body
  txt "活着"
@done
@mind
  state nul = null
  every 5 {
    boom()
  }
  fn boom { nul.x = 1 }
@done
`;
  const h = mount(src, root, { document: doc, hooks });
  await new Promise((r) => setTimeout(r, 80));
  const snap = faults.snapshot();
  assert.ok(snap.entries.some((e) => /定时器出错/.test(e.msg)), '错误被隔离上报');
  assert.ok(snap.entries.some((e) => /定时器连续出错 5 次，已熔断停止/.test(e.msg)), '连错 5 次后熔断');
  const c1 = faults.count;
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(faults.count, c1, '熔断后不再产生新故障');
  assert.ok(findText(root, '活着'), '页面本体继续活着');
  h.dispose();
  faults.reset();
});

/* ================================================================ 翻译器 */
console.log('\n[8] 翻译成原生 html / css / js');

test('translate(counter) 三元组内容', () => {
  const t = translate(COUNTER, { sourceName: 'counter.kvm' });
  assert.ok(t.html.includes('<div class="kvm-stage"'), '原生骨架');
  assert.ok(t.html.includes('<button'), '原生 button');
  assert.ok(t.html.includes('data-kvm-on="tap"'), '事件标记');
  assert.ok(t.html.includes('<!--kvm:when-->'), 'when 锚点');
  assert.ok(t.css.includes('.kvm-box.card{'), '原生 CSS 规则');
  assert.ok(t.css.includes('padding:28px'), '自有属性已翻译');
  assert.ok(t.js.includes('function sig('), '信号核心');
  assert.ok(t.js.includes('F.inc'), '函数表');
  assert.ok(t.js.includes('G.count = sig('), '状态信号');
  assert.ok(t.js.includes('ON('), '事件挂接');
  assert.ok(!t.js.includes('innerHTML'), '全程不用 innerHTML');
});

test('translate(todo)：for / 路径赋值 / 双向绑定', () => {
  const t = translate(TODO, { sourceName: 'todo.kvm' });
  assert.ok(t.js.includes('__for('), 'for 翻译成 __for');
  assert.ok(t.js.includes('setPath('), '路径赋值 copy-on-write');
  assert.ok(t.js.includes('__bind('), '双向绑定');
  assert.ok(t.js.includes('remove('), 'remove 内建');
  assert.ok(t.html.includes('<!--kvm:for-->'), 'for 骨架锚点');
});

test('assemble：单文件原生产物', () => {
  const t = translate(COUNTER, { sourceName: 'counter.kvm' });
  const html = assemble(t);
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes('<div id="kvm-root"></div>'));
  assert.ok(html.includes(t.css.slice(0, 60)), '内联 css');
  assert.ok(html.includes(t.js.slice(0, 60)), '内联 js');
  assert.ok(html.includes('<title>KVM_LC · 计数器</title>'));
});

test('三个演示应用全部可翻译', () => {
  for (const [name, src] of [['counter', COUNTER], ['todo', TODO], ['guide', GUIDE]]) {
    const t = translate(src, { sourceName: `${name}.kvm` });
    assert.ok(t.html.length > 200 && t.js.length > 2000 && t.css.length > 500, name);
  }
});

test('translate 支持 after / every → __timer 生成', () => {
  const src = `@page t
@body
  txt "x"
@done
@mind
  state n = 0
  after 100 {
    n = 1
  }
  every 50 {
    n = n + 1
  }
@done
`;
  const t = translate(src, { sourceName: 't.kvm' });
  assert.ok(t.js.includes('__timer(0, 100'), 'after → 一次性定时器');
  assert.ok(t.js.includes('__timer(1, 50'), 'every → 节拍定时器');
  assert.ok(t.js.includes('function __timer'), '生成产物自带 __timer 助手（含熔断）');
});

test('翻译产物是确定性的（两次逐字节相同）', () => {
  const a = translate(COUNTER, { sourceName: 'counter.kvm' });
  const b = translate(COUNTER, { sourceName: 'counter.kvm' });
  assert.equal(a.html, b.html);
  assert.equal(a.css, b.css);
  assert.equal(a.js, b.js);
});

/* ================================================================ 路由 */
console.log('\n[9] 路由与政策');

test('routePage：hash → .kvm 应用名', () => {
  assert.equal(routePage('#/todo.kvm', {}), 'todo.kvm');
  assert.equal(routePage('#todo.kvm', {}), 'todo.kvm');
  assert.equal(routePage('', {}), DEFAULT_PAGE);
  assert.ok(routePage('#/evil.html', {}).startsWith('__invalid__'));
  assert.ok(routePage('#/a/b.kvm', {}).startsWith('__invalid__'));
  assert.ok(routePage('#/../kvm.js', {}).startsWith('__invalid__'));
  assert.equal(routePage('', { page: 'guide.kvm' }), 'guide.kvm');
});

test('版本与词表导出', () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
  assert.ok(TAGS.box && TAGS.btn && !TAGS.div);
  assert.ok(SKIN_PROPS.pad && !SKIN_PROPS.color);
});

/* ================================================================ 启动链路 */
console.log('\n[10] 虚拟机启动（boot：BIOS → fetch → 编译 → 页面）');

await testAsync('boot 成功：先 BIOS 后页面，fetch 打到 apps/*.kvm', async () => {
  const doc = makeDoc();
  const root = doc.createElement('div');
  const calls = [];
  const handle = await boot(root, {
    document: doc,
    delay: 0,
    page: 'counter.kvm',
    fetch: async (url) => {
      calls.push(url);
      return { ok: true, status: 200, text: async () => COUNTER };
    },
    hooks,
  });
  assert.ok(handle, '返回挂载句柄');
  assert.deepEqual(calls, ['apps/counter.kvm'], '按 text/plain 路径取应用');
  /* 页面出现，BIOS 已退场 */
  assert.ok(findTag(root, 'h1'), '页面渲染出来了');
  assert.equal(root.childNodes.filter((n) => n.nodeType === 1).length, 1, '只剩页面根');
  assert.ok(!root.textContent.includes('核心 kvm.js'), 'BIOS 已移除');
  assert.ok(root.textContent.includes('KVM_LC 计数器'), '页面文案在');
  handle.dispose();
});

await testAsync('boot 失败：应用 404 → 虚拟机错误页，页面不出现', async () => {
  const doc = makeDoc();
  const root = doc.createElement('div');
  const handle = await boot(root, {
    document: doc,
    delay: 0,
    page: 'ghost.kvm',
    fetch: async () => ({ ok: false, status: 404, text: async () => '' }),
    hooks,
  });
  assert.equal(handle, null);
  assert.ok(root.textContent.includes('应用不存在'), '显示 404 说明');
  assert.ok(!findTag(root, 'h1'), '没有任何页面内容');
});

await testAsync('boot 解析 @use：依次拉取 .kvm → .kvs → .kvl 后才出页面', async () => {
  const doc = makeDoc();
  const root = doc.createElement('div');
  const files = {
    'apps/todo.kvm': TODO_RAW,
    'apps/todo.kvs': read('apps/todo.kvs'),
    'apps/todo.kvl': read('apps/todo.kvl'),
  };
  const calls = [];
  const handle = await boot(root, {
    document: doc,
    delay: 0,
    page: 'todo.kvm',
    fetch: async (url) => {
      calls.push(url);
      const body = files[url];
      return body !== undefined
        ? { ok: true, status: 200, text: async () => body }
        : { ok: false, status: 404, text: async () => '' };
    },
    hooks,
    autoSweep: false,
  });
  assert.ok(handle, '页面挂载成功');
  assert.deepEqual(calls, ['apps/todo.kvm', 'apps/todo.kvs', 'apps/todo.kvl'], '按引用顺序拉取三个后缀文件');
  assert.ok(findText(root, '待办'), '合并后页面出现');
  handle.dispose();
});

await testAsync('boot 失败：编译错误 → 显示行号，页面不出现', async () => {
  const doc = makeDoc();
  const root = doc.createElement('div');
  const handle = await boot(root, {
    document: doc,
    delay: 0,
    page: 'bad.kvm',
    fetch: async () => ({ ok: true, status: 200, text: async () => '@body\n  div "x"\n@done\n' }),
    hooks,
  });
  assert.equal(handle, null);
  assert.ok(root.textContent.includes('编译失败'), '显示编译失败');
  assert.ok(root.textContent.includes('不认原生标签'), '带出具体错误');
  assert.ok(!findTag(root, 'h1'), '页面没出现');
});

/* ================================================================ 服务器 */
console.log('\n[11] 服务器：后缀接管');

async function withServer(fn) {
  const child = spawn(process.execPath, ['server/serve.mjs', '--port', '0'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server 启动超时: ' + out)), 8000);
    child.stdout.on('data', (d) => {
      out += d.toString();
      const m = out.match(/LISTENING (\d+)/);
      if (m) { clearTimeout(timer); resolve(Number(m[1])); }
    });
    child.on('exit', (code) => reject(new Error('server 提前退出 ' + code + ': ' + out)));
  });
  try {
    await fn(port);
  } finally {
    child.kill('SIGTERM');
  }
}

await testAsync('GET / 返回引导外壳（无页面内容）', async () => {
  await withServer(async (port) => {
    const res = await fetch(`http://localhost:${port}/`);
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.ok(body.includes('id="kvm-root"'), '有根节点');
    assert.ok(body.includes('./kvm.js'), '引导虚拟机');
    assert.ok(!body.includes('计数器'), '外壳里没有任何页面内容');
    assert.ok(!body.includes('@page'), '外壳里没有 .kvm 源码');
  });
});

await testAsync('GET /kvm.js 与内核模块 /kvm/*.js 放行（白名单）', async () => {
  await withServer(async (port) => {
    const res = await fetch(`http://localhost:${port}/kvm.js`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /javascript/);
    const body = await res.text();
    assert.ok(body.includes('KVM_LC'));
    assert.ok(body.includes('boot'));
    /* 内核分层模块（门面相对导入）也要可达 */
    for (const mod of ['core', 'caps', 'mind', 'parser', 'runtime', 'render', 'codegen', 'boot']) {
      const m = await fetch(`http://localhost:${port}/kvm/${mod}.js`);
      assert.equal(m.status, 200, `/kvm/${mod}.js 应可达`);
      assert.match(m.headers.get('content-type'), /javascript/);
      assert.ok((await m.text()).length > 500, `/kvm/${mod}.js 内容非空`);
    }
    /* 白名单之外的 .js 依旧被接管 */
    const evil = await fetch(`http://localhost:${port}/kvm/evil.js`);
    assert.equal(evil.status, 404);
    const outside = await fetch(`http://localhost:${port}/other.js`);
    assert.equal(outside.status, 404);
    assert.ok((await outside.text()).includes('接管'));
  });
});

await testAsync('GET /apps/counter.kvm 以 text/plain 提供（无执行权）', async () => {
  await withServer(async (port) => {
    const res = await fetch(`http://localhost:${port}/apps/counter.kvm`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/plain/);
    const body = await res.text();
    assert.ok(body.startsWith('@page counter'));
  });
});

await testAsync('.kvs / .kvl 源码以 text/plain 提供（无执行权）', async () => {
  await withServer(async (port) => {
    const s = await fetch(`http://localhost:${port}/apps/todo.kvs`);
    assert.equal(s.status, 200);
    assert.match(s.headers.get('content-type'), /text\/plain/);
    assert.ok((await s.text()).includes('box.card'), '.kvs 内容可达');
    const l = await fetch(`http://localhost:${port}/apps/todo.kvl`);
    assert.equal(l.status, 200);
    assert.match(l.headers.get('content-type'), /text\/plain/);
    assert.ok((await l.text()).includes('fn doneCount'), '.kvl 内容可达');
    /* apps/ 之外的同后缀与不存在文件都要被拒 */
    const outside = await fetch(`http://localhost:${port}/x.kvs`);
    assert.equal(outside.status, 404);
    assert.ok((await outside.text()).includes('不合法'));
    const missing = await fetch(`http://localhost:${port}/apps/nope.kvl`);
    assert.equal(missing.status, 404);
  });
});

await testAsync('.html / .css / 其余 .js 全部被接管（404 + 说明）', async () => {
  await withServer(async (port) => {
    for (const p of ['/index.html', '/page.html', '/style.css', '/app.js', '/x.htm']) {
      const res = await fetch(`http://localhost:${port}${p}`);
      assert.equal(res.status, 404, p);
      const body = await res.text();
      assert.ok(body.includes('接管'), `${p} 应说明后缀被接管`);
    }
  });
});

await testAsync('不存在的 .kvm 应用 → 404；方法限制 → 405', async () => {
  await withServer(async (port) => {
    const res = await fetch(`http://localhost:${port}/apps/nope.kvm`);
    assert.equal(res.status, 404);
    assert.ok((await res.text()).includes('应用不存在'));
    const post = await fetch(`http://localhost:${port}/`, { method: 'POST' });
    assert.equal(post.status, 405);
  });
});

/* ================================================================ 能力层 */
console.log('\n[12] 能力层：@need 声明 → 虚拟机 API（浏览器功能唯一通道）');

test('@need 解析与未知能力名报错', () => {
  const p = parse('@need store, net\n@need clip\n@page t\n@body\n  txt "x"\n@done\n', 't.kvm');
  assert.deepEqual([...p.needs].sort(), ['clip', 'net', 'store']);
  assert.throws(() => parse('@need storee\n@page t\n@body\n  txt "x"\n@done\n', 't.kvm'), /未知能力 "storee"/);
  assert.throws(() => parse('@need\n@page t\n@body\n  txt "x"\n@done\n', 't.kvm'), /@need 后面要写能力名/);
});

test('未声明能力 → 编译期静态拒绝（提示 @need）', () => {
  const src = `@page t
@body
  btn on:tap=go "存"
@done
@mind
  fn go { save("k", 1) }
@done
`;
  assert.throws(() => parse(src, 't.kvm'), /@need store/);
  const ok = parse('@need store\n' + src, 't.kvm');
  assert.ok(ok.needs.has('store'));
});

test('能力函数进词表，但受 CAP_GATE 静态门控', () => {
  assert.equal(CAP_GATE.save, 'store');
  assert.equal(CAP_GATE.httpGet, 'net');
  assert.equal(CAP_GATE.sockOpen, 'socket');
  for (const c of CAPS) for (const f of c.fns) assert.ok(isBuiltin(f), `${f} 应是内建`);
});

await testAsync('store：save/load/drop/storeKeys 按页面命名空间隔离', async () => {
  const hadLs = 'localStorage' in globalThis;
  const oldLs = globalThis.localStorage;
  const mem = new Map();
  globalThis.localStorage = {
    get length() { return mem.size; },
    key: (i) => [...mem.keys()][i] ?? null,
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: (k) => { mem.delete(k); },
  };
  try {
    mem.set('kvm:other.kvm:secret', '"别人的"'); // 别的页面的数据
    const doc = makeDoc();
    const root = doc.createElement('div');
    const src = `@need store
@page t
@body
  btn on:tap=go "存"
  txt "{{ out }}"
@done
@mind
  state out = ""
  fn go {
    save("k", { a: 1 })
    out = str(load("k").a) + "/" + join(storeKeys(), ",")
  }
@done
`;
    const h = mount(src, root, { document: doc, sourceName: 't.kvm', hooks });
    findTags(root, 'button')[0].fire('click');
    assert.equal(h.get('out'), '1/k', '只看到自己命名空间的键');
    assert.ok(mem.has('kvm:t.kvm:k'), '底层键带页面前缀');
    assert.ok(!mem.has('kvm:t.kvm:secret'), '读不到别的页面的数据');
    h.dispose();
  } finally {
    if (hadLs) globalThis.localStorage = oldLs; else delete globalThis.localStorage;
  }
});

await testAsync('net：httpGet 回调（函数名作参数）+ 状态码回传', async () => {
  const hadFetch = 'fetch' in globalThis;
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (url) => ({ ok: true, status: 200, text: async () => `PONG:${url}` });
  try {
    const doc = makeDoc();
    const root = doc.createElement('div');
    const src = `@need net
@page t
@body
  btn on:tap=go "请求"
  txt "{{ out }}"
@done
@mind
  state out = ""
  fn go {
    httpGet("/ping", 收到, 失败)
  }
  fn 收到(data, status) {
    out = data + "#" + str(status)
  }
  fn 失败(msg) {
    out = "ERR:" + msg
  }
@done
`;
    const h = mount(src, root, { document: doc, sourceName: 't.kvm', hooks });
    findTags(root, 'button')[0].fire('click');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(h.get('out'), 'PONG:/ping#200', 'ok 回调收到数据与状态码');
    h.dispose();
  } finally {
    if (hadFetch) globalThis.fetch = oldFetch; else delete globalThis.fetch;
  }
});

test('net：javascript: 地址在运行期被协议白名单拒绝（隔离上报）', () => {
  faults.reset();
  const doc = makeDoc();
  const root = doc.createElement('div');
  const src = `@need net
@page t
@body
  btn on:tap=go "坏请求"
@done
@mind
  fn go { httpGet("javascript:alert(1)", ok1, bad1) }
  fn ok1(a) { log(a) }
  fn bad1(m) { log(m) }
@done
`;
  const h = mount(src, root, { document: doc, hooks });
  findTags(root, 'button')[0].fire('click');
  assert.ok(faults.snapshot().entries.some((e) => /只允许 http\/https/.test(e.msg)), '协议被拒绝且被隔离：' + JSON.stringify(faults.snapshot().entries.slice(-1)));
  h.dispose();
  faults.reset();
});

await testAsync('能力不可用（浏览器没这个 API）→ 受控报错，页面继续活着', async () => {
  faults.reset();
  const doc = makeDoc();
  const root = doc.createElement('div');
  /* Node 环境没有 navigator.clipboard → clipWrite 必须受控失败 */
  const src = `@need clip
@page t
@body
  btn on:tap=go "复制"
  txt "页面还活着"
@done
@mind
  fn go { clipWrite("x") }
@done
`;
  const h = mount(src, root, { document: doc, hooks });
  findTags(root, 'button')[0].fire('click');
  assert.ok(faults.snapshot().entries.some((e) => /clip 能力不可用/.test(e.msg)), '受控报错：' + JSON.stringify(faults.snapshot().entries.slice(-1)));
  assert.ok(findText(root, '页面还活着'), '页面本体不受影响');
  h.dispose();
  faults.reset();
});

test('URL 消毒：静态 javascript: href 编译期拒绝', () => {
  const src = `@page t
@body
  link href="javascript:alert(1)" "点我"
@done
`;
  assert.throws(() => parse(src, 't.kvm'), /白名单协议/);
  const ok = parse('@page t\n@body\n  link href="https://example.com" "站"\n@done\n', 't.kvm');
  assert.equal(ok.body.children[0].attrs[0].value, 'https://example.com');
});

test('URL 消毒：safeUrl 抗换行绕过 + src 只认图片 data', () => {
  assert.equal(safeUrl('javascript:alert(1)', 'href'), '');
  assert.equal(safeUrl('java\nscript:alert(1)', 'href'), '', '换行绕过被剥空白后识别');
  assert.equal(safeUrl('  \tJAVAscript:alert(1)', 'href'), '');
  assert.equal(safeUrl('https://a.b/c', 'href'), 'https://a.b/c');
  assert.equal(safeUrl('mailto:x@y.z', 'href'), 'mailto:x@y.z');
  assert.equal(safeUrl('#section', 'href'), '#section');
  assert.equal(safeUrl('/relative/x', 'href'), '/relative/x');
  assert.equal(safeUrl('data:text/html,<script>', 'src'), '', '非图片 data 被拒');
  assert.equal(safeUrl('data:image/png;base64,AAAA', 'src'), 'data:image/png;base64,AAAA');
  assert.equal(safeUrl('javascript:alert(1)', 'src'), '');
});

await testAsync('动态 href 也在渲染期消毒（{{ }} 拼不出危险协议）', async () => {
  const doc = makeDoc();
  const root = doc.createElement('div');
  const src = `@page t
@body
  link href="{{ u }}" "走"
@done
@mind
  state u = "https://ok.example"
@done
`;
  const h = mount(src, root, { document: doc, hooks });
  const a = findTags(root, 'a')[0];
  assert.equal(a.getAttribute('href'), 'https://ok.example');
  h.set('u', 'javascript:alert(1)');
  assert.equal(a.getAttribute('href'), '', '危险协议被消毒成空');
  h.dispose();
});

test('导出通道一致性：CAPS 表 ↔ PRELUDE 实现（parity）', () => {
  for (const c of CAPS) {
    for (const f of c.fns) {
      assert.ok(new RegExp(`function ${f}\\b`).test(CAPS_PRELUDE_SRC), `PRELUDE 缺少 ${f}()`);
      assert.equal(CAP_GATE[f], c.need, `${f} 应门控到 ${c.need}`);
    }
  }
  const needs = CAPS.map((c) => c.need).join(', ');
  const src = `@need ${needs}
@page t
@body
  btn on:tap=go "跑"
@done
@mind
  fn go { save("k", 1) }
@done
`;
  const t = translate(src, { sourceName: 't.kvm' });
  assert.ok(t.js.includes('function save('), '产物含 store 实现');
  assert.ok(t.js.includes('function sockOpen('), '产物含 socket 实现');
  assert.ok(t.js.includes('__capctx'), '产物含能力上下文');
  assert.ok(!t.js.includes('__KVM_PAGE__'), '页面名占位已注入');
  assert.ok(t.js.includes("page: 't.kvm'"), '命名空间用页面名');
});

test('未声明能力的页面，产物不携带能力实现（默认拒绝）', () => {
  const src = '@page t\n@body\n  txt "hi"\n@done\n';
  const t = translate(src, { sourceName: 't.kvm' });
  assert.ok(!t.js.includes('function save('), '未 @need 不打包 store');
});

/* ================================================================ 语法大扩容 + 隔离加固 */
console.log('\n[13] 语法大扩容（v0.4）与虚拟机隔离加固');

test('while 循环 + break / continue', () => {
  const r = rt(`@mind
  state sum = 0
  fn go {
    let i = 0
    while i < 100 {
      i = i + 1
      if i > 7 { break }
      if i == 3 { continue }
      sum = sum + i
    }
  }
@done
`);
  r.call('go');
  assert.equal(r.get('sum'), 25); // 跳过 3、到 8 就 break：1+2+4+5+6+7
});

test('while 死循环被熔断（10000 轮上限）', () => {
  const r = rt('@mind\n  fn go {\n    while 1 { }\n  }\n@done\n');
  assert.throws(() => r.call('go'), /while 超过 10000|步数|超限/);
});

test('break / continue 只能写在循环里（静态拦截）', () => {
  assert.throws(() => rt('@mind\n  fn go {\n    break\n  }\n@done\n'), /只能写在 for \/ while/);
  assert.throws(() => rt('@mind\n  fn go {\n    continue\n  }\n@done\n'), /只能写在 for \/ while/);
});

test('字符串工具族：split/replace/at/前后缀/includes/repeat/slice/idxOf/first/last/rev', () => {
  const r = rt(`@mind
  fn t {
    return [len(split("a,b,c", ",")), replace("hey", "y", "a"), at("hello", -1), startsWith("kvm", "kv"), endsWith("kvm", "vm"), includes("kvm", "vm"), repeat("ab", 3), slice("hello", 1, 3), idxOf("abc", "b"), first("abc"), last("abc"), rev("abc")]
  }
@done
`);
  assert.deepEqual(r.call('t'), [3, 'hea', 'o', true, true, true, 'ababab', 'el', 1, 'a', 'c', 'cba']);
});

test('数组工具族：concat/sum/first/last/rev/slice', () => {
  const r = rt(`@mind
  fn t {
    return [concat([1], [2]), concat("a", "b"), sum([1, 2, 3]), first([9, 8]), last([9, 8]), rev([1, 2]), slice([1, 2, 3, 4], 1, 3)]
  }
@done
`);
  assert.deepEqual(r.call('t'), [[1, 2], 'ab', 6, 9, 8, [2, 1], [2, 3]]);
});

test('sortBy：默认升序 / "-" 降序 / 函数键', () => {
  const r = rt(`@mind
  fn neg(x) { return 0 - x }
  fn t {
    return [sortBy([3, 1, 2]), sortBy([3, 1, 2], "-"), sortBy([3, 1, 2], neg)]
  }
@done
`);
  assert.deepEqual(r.call('t'), [[1, 2, 3], [3, 2, 1], [3, 2, 1]]);
});

test('map / filter 高阶函数（参数位直接写函数名）', () => {
  const r = rt(`@mind
  fn double(x) { return x * 2 }
  fn even(x) { return x % 2 == 0 }
  fn t {
    let xs = [1, 2, 3, 4]
    return [map(xs, double), filter(xs, even)]
  }
@done
`);
  assert.deepEqual(r.call('t'), [[2, 4, 6, 8], [2, 4]]);
});

test('数学 / 类型 / 编码：clamp/type/fixed/sqrt/pow/encode/decode', () => {
  const r = rt(`@mind
  fn t {
    return [clamp(15, 0, 10), clamp(-1, 0, 10), type([1]), type("a"), type(1), type(true), type(null), fixed(3.14159, 2), sqrt(9), pow(2, 10), encode({a: 1})]
  }
  fn back {
    return decode(encode({a: 1})).a
  }
@done
`);
  const out = r.call('t');
  assert.deepEqual(out.slice(0, 7), [10, 0, 'arr', 'str', 'num', 'bool', 'null']);
  assert.equal(out[7], '3.14');
  assert.equal(out[8], 3);
  assert.equal(out[9], 1024);
  assert.equal(out[10], '{"a":1}');
  assert.equal(r.call('back'), 1);
});

test('时间族：day/clock/weekday（当前时间，零参数）', () => {
  const r = rt(`@mind
  fn t {
    return [day(), clock(), weekday()]
  }
@done
`);
  const [d, c, w] = r.call('t');
  assert.match(d, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(c, /^\d{2}:\d{2}:\d{2}$/);
  assert.ok(Number.isInteger(w) && w >= 0 && w <= 6, `weekday 应是 0-6，实际 ${w}`);
});

test('隔离：字符串拼接封顶（s = s + s 冲不破 100 万字符）', () => {
  const r = rt(`@mind
  fn go {
    let s = "x"
    let i = 0
    while i < 40 {
      s = s + s
      i = i + 1
    }
  }
@done
`);
  assert.throws(() => r.call('go'), /字符串超过 1000000 字符上限/);
});

test('隔离：repeat 次数封顶（最多 10 万次）', () => {
  const r = rt('@mind\n  fn t {\n    return len(repeat("x", 2000000))\n  }\n@done\n');
  assert.equal(r.call('t'), 100000);
});

test('隔离：stats().caps 能力审计（每次浏览器功能调用都记账）', () => {
  const mem = new Map();
  const old = globalThis.localStorage;
  globalThis.localStorage = {
    get length() { return mem.size; },
    key: (i) => [...mem.keys()][i] ?? null,
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: (k) => { mem.delete(k); },
  };
  try {
    const r = rt(`@need store
@mind
  fn go { save("a", 1) }
  fn t { return stats().caps }
@done
`);
    r.call('go');
    const caps = r.call('t');
    assert.ok(caps.save >= 1, `save 应被记账，实际 ${JSON.stringify(caps)}`);
  } finally {
    if (old === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = old;
  }
});

test('导出通道：别名 / 布尔 / new / vid 属性翻译', () => {
  const t = translate(`@page t
@body
  box tip="提示" "x"
  area lines="3"
  btn off=1 "禁"
  field lock=1
  link href="https://example.com" new=1 "开"
  vid src="v.mp4" auto=1 mute=1
@done
`, { sourceName: 't.kvm' });
  assert.ok(t.html.includes('title="提示"'), 'tip → title');
  assert.ok(t.html.includes('rows="3"'), 'lines → rows');
  assert.ok(t.html.includes('disabled'), 'off → disabled');
  assert.ok(t.html.includes('readonly'), 'lock → readonly');
  assert.ok(t.html.includes('target="_blank"'), 'new → target');
  assert.ok(t.html.includes('rel="noopener"'), 'new → rel=noopener');
  assert.ok(t.html.includes('autoplay'), 'auto → autoplay');
  assert.ok(t.html.includes('muted'), 'mute → muted');
});

test('导出通道：新标签 grid/table/trow/tcell/vid + head=1 → th', () => {
  const t = translate(`@page t
@body
  table
    trow
      tcell head=1 "名"
      tcell "值"
  grid
    box "a"
  vid src="v.mp4"
@done
`, { sourceName: 't.kvm' });
  assert.ok(t.html.includes('<table'), 'table');
  assert.ok(t.html.includes('<th'), 'head=1 → th');
  assert.ok(t.html.includes('<td'), 'tcell → td');
  assert.ok(t.html.includes('kvm-grid'), 'grid');
  assert.ok(t.html.includes('<video'), 'vid → video');
});

test('导出通道：on:dbl / on:long / on:over / on:out + while 进产物', () => {
  const t = translate(`@page t
@body
  box on:dbl=go on:long=go on:over=go on:out=go "x"
@done
@mind
  fn go {
    let i = 0
    while i < 10 {
      i = i + 1
      if i > 5 { break }
    }
  }
@done
`, { sourceName: 't.kvm' });
  assert.ok(t.js.includes('"dbl"'), 'on:dbl 绑定');
  assert.ok(t.js.includes('"long"'), 'on:long 绑定');
  assert.ok(t.js.includes('"over"'), 'on:over 绑定');
  assert.ok(t.js.includes('"out"'), 'on:out 绑定');
  assert.ok(t.js.includes("dbl: 'dblclick'"), 'ON 映射 dbl → dblclick');
  assert.ok(t.js.includes("over: 'pointerover'"), 'ON 映射 over → pointerover');
  assert.ok(t.js.includes("ev === 'long'"), 'ON 合成长按');
  assert.ok(t.js.includes('while ('), 'while 导出');
  assert.ok(t.js.includes('10000'), 'while 轮次护栏');
  assert.ok(t.js.includes('break;'), 'break 导出');
});

test('导出通道：map 高阶调用可翻译（F.fn 闭包）', () => {
  const t = translate(`@page t
@body
  btn on:tap=go "x"
@done
@mind
  fn double(x) { return x * 2 }
  fn go {
    let ys = map([1, 2], double)
  }
@done
`, { sourceName: 't.kvm' });
  assert.ok(t.js.includes('F.double.apply'), 'map 的函数参数编译成闭包');
});

test('@skin：pos 定位 / hover 修饰 / blur / trans', () => {
  const p = parse(`@skin
  box pos=1 top=10 left=20
  hover box flow=col
  box blur=4
  box trans=0.3
@done
`, 'a.kvm');
  assert.ok(p.css.includes('position:absolute'), 'pos=1 → absolute');
  assert.ok(p.css.includes('top:10px'), 'top 带 px');
  assert.ok(p.css.includes(':hover'), 'hover 修饰选择器');
  assert.ok(p.css.includes('filter:blur(4px)'), 'blur 特殊编译');
  assert.ok(p.css.includes('transition:all 0.3'), 'trans 特殊编译');
});

/* ================================================================ v0.5：原生级表达力 + 兜底加固 */
console.log('\n[14] v0.5：原生能做的都能做 + 写烂了也兜底');

test('原型链保护（静态）：constructor/__proto__/prototype 四路拦截', () => {
  assert.throws(() => parse('@mind\n  fn f { return {}.constructor }\n@done\n', 't.kvm'), /禁止访问原型链属性/);
  assert.throws(() => parse('@mind\n  state o = {}\n  fn f { return o["__proto__"] }\n@done\n', 't.kvm'), /禁止访问原型链属性/);
  assert.throws(() => parse('@mind\n  fn f { let x = {__proto__: 1} }\n@done\n', 't.kvm'), /对象字面量禁止写/);
  assert.throws(() => parse('@mind\n  state o = {}\n  fn f { o.constructor = 1 }\n@done\n', 't.kvm'), /禁止写原型链属性/);
  // 正常字段完全不受影响
  const r = rt('@mind\n  state d = {name: "甲", score: 9}\n  fn f { return d.name + str(d.score) }\n@done\n');
  assert.equal(r.call('f'), '甲9');
});

test('原型链保护（动态）：运行期下标访问被拦', () => {
  const r = rt('@mind\n  state o = {}\n  fn f(k) { return o[k] }\n@done\n');
  assert.throws(() => r.call('f', 'constructor'), /禁止访问原型链属性/);
  assert.throws(() => r.call('f', '__proto__'), /禁止访问原型链属性/);
});

test('产物转义：页面字符串里的 </style> / </script> 破不了文档', () => {
  const t = translate('@page t\n@body\n  box "hi"\n@done\n', { sourceName: 't.kvm' });
  t.css += '/* </style><script>alert(1)</script> */';
  t.js += '// "</script><!--x-->"';
  const html = assemble(t, { title: 'x' });
  assert.ok(!html.includes('</style><script>'), 'style 未被提前闭合');
  assert.ok(html.includes('<\\/style'), 'css 已转义');
  assert.ok(!html.includes('</script><!--'), 'script 未被提前闭合');
  assert.ok(html.includes('<\\/script'), 'js 已转义');
});

test('事件词表 v0.5：scroll/right/resize/key/move/drag/drop 全部可解析', () => {
  const p = parse(`@page t
@body
  box on:scroll=go "滚"
  box on:right=go "右键"
  box on:resize=go "窗口"
  box on:key=go key="Escape" "_esc"
  board id="cv" w="300" h="200" on:move=draw
  box drag="payload" on:drag=go "拖"
  box on:drop=go "放"
  aud src="a.mp3" auto=1 loop=1
@done
@mind
  fn go { }
  fn draw { }
@done
`, 't.kvm');
  assert.equal(p.body.children.length, 8);
});

test('on:key 必须配 key="按键名"（静态校验）', () => {
  assert.throws(() => parse('@page t\n@body\n  box on:key=go "x"\n@done\n', 't.kvm'), /on:key 需要配 key=/);
  assert.throws(() => parse('@page t\n@body\n  box on:key=go key="{{ k }}" "x"\n@done\n', 't.kvm'), /key= 只接受静态值/);
});

test('hotkey / mouseX / mouseY / dropped 内建（页面可调，虚拟机登记）', () => {
  const r = rt(`@mind
  state log = ""
  fn save { log = log + "S" }
  fn go {
    hotkey("ctrl+s", save)
    log = log + str(mouseX()) + "/" + str(mouseY()) + "/" + dropped()
  }
@done
`);
  r.call('go');
  assert.equal(r.get('log'), '0/0/');
});

test('@skin v0.5：anim/dur/ease 动画 + wide/narrow 响应式', () => {
  const p = parse(`@skin
  box anim=spin dur=2s ease=linear
  wide box flow=row
  narrow col flow=col
  hover wide box bg=red
@done
`, 'a.kvm');
  assert.ok(p.css.includes('animation-name:kvm-spin'), 'anim 预设');
  assert.ok(p.css.includes('animation-duration:2s'), 'dur');
  assert.ok(p.css.includes('animation-timing-function:linear'), 'ease');
  assert.ok(p.css.includes('@media (min-width: 768px)'), 'wide 媒体查询');
  assert.ok(p.css.includes('@media (max-width: 767px)'), 'narrow 媒体查询');
  assert.ok(p.css.includes(':hover'), 'hover 可叠加');
  assert.ok(p.css.includes('@keyframes kvm-spin'), '内核自带 keyframes');
  assert.throws(() => parse('@skin\n  box anim=fly\n@done\n', 'a.kvm'), /anim 只接受预设/);
});

test('画板运行期：boardPen/boardFill/boardClr 走虚拟机通道（拿不到裸 ctx）', () => {
  const doc = makeDoc();
  const ops = [];
  const ctxMock = {
    fillStyle: '', strokeStyle: '', lineWidth: 0, font: '',
    clearRect: (...a) => ops.push(['clearRect', ...a]),
    fillRect: (...a) => ops.push(['fillRect', ...a]),
    strokeRect: (...a) => ops.push(['strokeRect', ...a]),
    beginPath: () => ops.push(['beginPath']),
    moveTo: (...a) => ops.push(['moveTo', ...a]),
    lineTo: (...a) => ops.push(['lineTo', ...a]),
    stroke: () => ops.push(['stroke']),
    arc: (...a) => ops.push(['arc', ...a]),
    fill: () => ops.push(['fill']),
    fillText: (...a) => ops.push(['fillText', ...a]),
  };
  const cv = {
    width: 300, height: 150,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    getContext: () => ctxMock,
  };
  doc.getElementById = (id) => (String(id) === 'cv' ? cv : null);
  const root = doc.createElement('div');
  const src = `@page t
@body
  board id="cv" w="300" h="150"
  btn on:tap=draw "画"
@done
@mind
  fn draw {
    boardPen("cv", "red", 3)
    boardFill("cv", 1, 2, 30, 40)
    boardBox("cv", 5, 6, 7, 8)
    boardClr("cv")
  }
@done
`;
  mount(src, root, { document: doc, sourceName: 't.kvm', hooks });
  findTags(root, 'button')[0].fire('click');
  const fill = ops.find((o) => o[0] === 'fillRect');
  assert.ok(fill, 'fillRect 被调用');
  assert.deepEqual(fill.slice(1), [1, 2, 30, 40]);
  assert.equal(ctxMock.fillStyle, 'red', 'boardPen 生效');
  const box = ops.find((o) => o[0] === 'strokeRect');
  assert.ok(box && box[1] === 5 && box[2] === 6, 'boardBox 描边');
  assert.equal(ctxMock.lineWidth, 3, 'boardBox 用笔宽');
  assert.ok(ops.some((o) => o[0] === 'clearRect'), 'boardClr 生效');
});

test('画板占位：无 DOM 环境受控报错（页面不裸崩）', () => {
  const r = rt('@mind\n  fn go { boardClr("nope") }\n@done\n');
  assert.throws(() => r.call('go'), /画板需要先渲染页面|找不到画板/);
});

test('导出通道 v0.5：hotkey/board*/dropped/mouseX/__idx/元素计数全进产物', () => {
  const t = translate(`@page t
@body
  board id="cv" w="100" h="80"
  box drag="x" on:drop=go on:right=go "放"
@done
@mind
  fn go {
    let p = dropped()
    hotkey("ctrl+s", go)
  }
@done
`, { sourceName: 't.kvm' });
  for (const s of [
    'function hotkey(', 'function boardClr(', 'function boardDot(', 'function boardTxt(',
    'function dropped(', 'function mouseX(', 'function __idx(',
    '元素超过 20000', 'draggable', '__drag.payload', "'contextmenu'",
    'F.go.apply(null, arguments)',
  ]) assert.ok(t.js.includes(s), `产物缺少 ${s}`);
  assert.ok(t.html.includes('<canvas'), 'board → canvas');
  assert.ok(t.html.includes('width="100"'), 'w → width 属性');
});

test('导出通道：aud 标签 + loop 属性', () => {
  const t = translate('@page t\n@body\n  aud src="a.mp3" auto=1 mute=1 loop=1\n@done\n', { sourceName: 't.kvm' });
  assert.ok(t.html.includes('<audio'), 'aud → audio');
  assert.ok(t.html.includes('autoplay') && t.html.includes('muted'), 'auto/mute 别名');
  assert.ok(t.html.includes('loop'), 'loop 属性');
});


/* ===== 15. 安全与兜底回归（全仓审计修复） ===== */
console.log('\n== 15. 安全回归 ==');
const mkrt = (src) => createRuntime(parse(src, 't.kvm'), { log() {}, toast() {}, title() {}, goto() {} });

test('样式值注入被拒（;{} 与换行）', () => {
  assert.throws(
    () => translate('@page t\n@skin\n box shadow="x } body{display:none} .y{a:b"\n@done\n', { sourceName: 't.kvm' }),
    /样式值含非法字符/,
  );
});

test('敌意 sourceName：产物 JS 仍可解析（引号/换行/</script）', () => {
  for (const name of ["e'.kvm", 'a\nb.kvm', 'x</script>.kvm', 'p\\q.kvm']) {
    const t2 = translate('@page t\n@body\n  txt hi\n@done\n', { sourceName: name });
    new Function(t2.js); // 语法错会直接抛
  }
});

test('range 预检查：先拒后分配（不等 400MB）', () => {
  const r = mkrt('@mind\n  fn f { return len(range(0, 50000000)) }\n@done\n');
  assert.throws(() => r.call('f'), /range 超过 10000 项/);
});

test('join 超过 1000000 字符上限被拒', () => {
  const r = mkrt(`@mind
  fn f {
    let xs = []
    let i = 0
    while i < 300 {
      xs = push(xs, repeat("y", 1000000))
      i = i + 1
    }
    return len(join(xs, ""))
  }
@done
`);
  assert.throws(() => r.call('f'), /字符串超过 1000000 字符上限/);
});

test('str(数组) 超过 1000000 字符上限被拒', () => {
  const r = mkrt(`@mind
  fn f {
    let xs = []
    let i = 0
    while i < 300 {
      xs = push(xs, repeat("y", 1000000))
      i = i + 1
    }
    return len(str(xs))
  }
@done
`);
  assert.throws(() => r.call('f'), /字符串超过 1000000 字符上限/);
});

test('split 结果超过 100000 项上限被拒', () => {
  const r = mkrt(`@mind
  fn f {
    let s = "x"
    let i = 0
    while i < 20 {
      s = s + s
      i = i + 1
    }
    return len(split(s, ""))
  }
@done
`);
  assert.throws(() => r.call('f'), /数组超过 100000 项上限|字符串超过/);
});

test('结构嵌套过深 → KvmError（不是 RangeError）', () => {
  const deep = '@page t\n@body\n' + '  div\n'.repeat(600) + '@done\n';
  try {
    parse(deep, 't.kvm');
    assert.fail('应当拒绝');
  } catch (e) {
    assert.ok(e.kvm === true, '必须是 KvmError：' + (e.msg || e.message));
    assert.ok(!/Maximum call stack/.test(e.message), '不能是栈溢出');
  }
});

test('mind 块嵌套过深 → KvmError', () => {
  const deep = '@mind\n' + '  if true {\n'.repeat(400) + '  }\n'.repeat(400) + '@done\n';
  try {
    parse(deep, 't.kvm');
    assert.fail('应当拒绝');
  } catch (e) {
    assert.ok(e.kvm === true, '必须是 KvmError：' + (e.msg || e.message));
  }
});

test('导出产物模板：正则转义不再被反引号吃掉', () => {
  const t2 = translate('@page t\n@body\n  txt hi\n@done\n', { sourceName: 't.kvm' });
  assert.ok(!/replace\(\/\[[\r\n]/.test(t2.js), '字符类里不能有真换行');
  assert.ok(t2.js.includes('data:image\\/'), 'data 正则需保留 \\/ 转义');
});

await testAsync('http 响应体 >2MB 被拒', async () => {
  const big = 'x'.repeat(3 * 1024 * 1024);
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(big) });
  try {
    const logs = [];
    const rt = createRuntime(parse(`@need net
@mind
  fn bad(m) {
    log("BAD:" + m)
  }
  fn go {
    httpGet("https://example.com/a", "ok", "bad")
    return 1
  }
@done
`, 't.kvm'), { log: (m) => logs.push(String(m)), toast() {}, title() {}, goto() {} });
    rt.call('go');
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(logs.some((l) => l.includes('响应超过 2MB 上限')), '收到：' + logs.join('|'));
  } finally {
    globalThis.fetch = realFetch;
  }
});

/* ================================================================ 汇总 */
console.log(`\n========================================`);
console.log(`通过 ${passed} · 失败 ${failed} · 合计 ${passed + failed}`);
if (failed) {
  console.log('\n失败详情：');
  for (const f of failures) {
    console.log(`\n✗ ${f.name}`);
    console.log(String(f.err && f.err.stack || f.err));
  }
  process.exit(1);
}
console.log('KVM_LC 全部测试通过 ✓');
