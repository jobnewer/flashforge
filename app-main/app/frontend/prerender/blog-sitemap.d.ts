/**
 * 为同目录的 `blog-sitemap.js` 补类型声明。
 *
 * `vite.config.ts` 属于 tsconfig.node.json 的 TS 工程，该工程未开启 allowJs，
 * 直接 import 纯 JS 模块会报 TS7016（隐式 any），因此必须在此提供配对声明。
 * 返回值喂给 vite-plugin-sitemap 的 lastmod：路由 → 最后修改时间。
 */
export function getSitemapLastmod(): Record<string, Date>;
