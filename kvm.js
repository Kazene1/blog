/* ===================================================================== *
 * KVM_LC —— 网页虚拟机 kvm（公共 API 门面）
 * ---------------------------------------------------------------------
 * 仓库政策：
 *   - 一切“网页”只允许自有后缀：.kvm（结构，替身 html）、
 *     .kvs（样式，替身 css）、.kvl（逻辑，替身 js）；
 *   - 仓库里不存在 .html / .css 页面文件；.js 只有本虚拟机与工具脚本；
 *   - 浏览器只认原生 html/css/js —— 由 kvm 虚拟机在运行期翻译；
 *   - 网页必须先载入本虚拟机、在虚拟机里执行，页面自己没有执行权。
 *
 * 实现按层拆分在 kvm/ 目录（可维护性）：
 *   core → mind → parser → { runtime, render, codegen } → boot
 * ================================================================== */
export * from './kvm/core.js';
export * from './kvm/caps.js';
export * from './kvm/mind.js';
export * from './kvm/parser.js';
export * from './kvm/runtime.js';
export * from './kvm/render.js';
export * from './kvm/codegen.js';
export * from './kvm/boot.js';
export { default } from './kvm/boot.js';
