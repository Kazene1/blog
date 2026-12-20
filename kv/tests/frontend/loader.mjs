/* ESM loader：把浏览器里的绝对路径 `/static/...` 映射到仓库中的文件。

   这样 node 可以直接 import 真实的前端模块，而不用把源码改写成测试专用版本。 */

import { pathToFileURL } from 'node:url';

const STATIC_ROOT = process.env.KV_STATIC_ROOT || '';

export async function resolve(specifier, context, nextResolve) {
  if (STATIC_ROOT && specifier.startsWith('/static/')) {
    return {
      url: pathToFileURL(STATIC_ROOT + specifier.slice('/static'.length)).href,
      shortCircuit: true,
    };
  }
  return nextResolve(specifier, context);
}
