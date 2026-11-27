/**
 * 为同目录的 `blog-routes.js` 补类型声明。
 *
 * `vite.config.ts` 属于 tsconfig.node.json 的 TS 工程，该工程未开启 allowJs，
 * 直接 import 纯 JS 模块会报 TS7016（隐式 any），因此必须在此提供配对声明。
 * 新增 prerender/*.js 导出函数时，请同步补同名 .d.ts，并保持签名与实现一致。
 */
export function getBlogRoutes(): string[];
