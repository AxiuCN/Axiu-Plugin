/**
 * compat：genshin `model/mys/mysApi.js`
 *
 * Axiu 自有的 `model/mys/mysApi.js` 在 2.7.0 已对齐契约：
 * 三参 `(uid, cookie, option)`、`getHeaders(query, body)`、`generateSeed`。
 * 第三方（如 ZZZ-Plugin）会 `extends` 它并覆盖 `getServer` / `apiTool`，这里不做包装。
 */
export { default } from '../../model/mys/mysApi.js'
