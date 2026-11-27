/**
 * 应用发布（Publish）—— 前端数据层。
 *
 * 与《应用发布功能技术方案》§6.2 / §7.5 对齐：
 * - 管理端接口统一前缀 `/api/v1/publish`，服务端返回 snake_case，这里映射为 camelCase；
 * - 纯函数（校验 / slug / 体积）用于提交前预校验，最终以服务端结果为准。
 */
import { client } from './api';
import { projectFromRow, type ProjectRow } from './store';
import type {
  Project,
  ProjectFile,
  PublishedSite,
  PublishedVersion,
  PublishStatus,
  PublishVisibility,
} from './types';

/** 发布数据变化事件：列表页、项目页徽标监听它刷新。 */
export const PUBLISH_EVENT = 'atomforge:publish-change';

/** 常量与服务端 PUBLISH_MAX_* 保持一致（技术方案 §7.4）。 */
export const PUBLISH_MAX_FILES = 30;
export const PUBLISH_MAX_FILE_BYTES = 1024 * 1024;
export const PUBLISH_MAX_TOTAL_BYTES = 5 * 1024 * 1024;

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const RESERVED_SLUGS = new Set([
  's',
  'api',
  'admin',
  'login',
  'logout',
  'auth',
  'health',
  'static',
  'assets',
  'pub',
  'blog',
  'docs',
  'published',
  'publish',
  'project',
  'build',
  'templates',
  'usage',
  'community',
  'sitemap.xml',
  'robots.txt',
]);

/* ------------------------------------------------------------------ */
/* 纯函数：判据 / slug（便于直测）                                     */
/* ------------------------------------------------------------------ */

export function isPublishedProjectId(id: string): boolean {
  return /^\d+$/.test(id);
}

export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function hasRootIndex(files: ProjectFile[]): boolean {
  return files.some((file) => file.path.replace(/^\.?\//, '').toLowerCase() === 'index.html');
}

export function validateSnapshot(
  files: ProjectFile[],
): { ok: boolean; status?: number; reason?: string } {
  if (!Array.isArray(files) || files.length === 0) {
    return { ok: false, status: 422, reason: '当前产物为空，无法发布。请先在对话中让 Agent 生成页面。' };
  }
  if (!hasRootIndex(files)) {
    return {
      ok: false,
      status: 422,
      reason: '当前产物没有根路径的 index.html，无法作为静态站点发布。请先在对话中让 Agent 生成页面。',
    };
  }
  if (files.length > PUBLISH_MAX_FILES) {
    return { ok: false, status: 413, reason: `文件数量 ${files.length} 超过 ${PUBLISH_MAX_FILES} 个上限` };
  }
  const oversized = files.find((file) => utf8Bytes(file.content) > PUBLISH_MAX_FILE_BYTES);
  if (oversized) {
    return { ok: false, status: 413, reason: `文件 ${oversized.path} 超过 1MB 单文件上限` };
  }
  const total = files.reduce((sum, file) => sum + utf8Bytes(file.content), 0);
  if (total > PUBLISH_MAX_TOTAL_BYTES) {
    return { ok: false, status: 413, reason: '发布内容超过 5MB 限制' };
  }
  return { ok: true };
}

/** 与 §3.1 的 canPublish 一一对应；该函数只做展示层预校验。 */
export function canPublish(
  project: Project | null,
  signedIn: boolean,
): { ok: boolean; reason?: string } {
  if (!project) return { ok: false, reason: '项目尚未加载完成' };
  if (!signedIn) return { ok: false, reason: '登录后才能发布。当前访客项目只保存在本浏览器。' };
  if (!isPublishedProjectId(project.id)) {
    return { ok: false, reason: '这个应用还没保存到账号，保存后才能发布。' };
  }
  const snapshot = validateSnapshot(project.files);
  if (!snapshot.ok) return { ok: false, reason: snapshot.reason ?? '当前产物还不能发布' };
  return { ok: true };
}

export function slugify(title: string): string {
  const base = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '');
  return base || 'app';
}

export function randomSuffix(length = 6): string {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

export function suggestSlug(title: string): string {
  return `${slugify(title)}-${randomSuffix()}`;
}

export function validateSlug(slug: string): { ok: boolean; reason?: string } {
  if (!slug) return { ok: false, reason: '请填写访问路径' };
  if (slug.length < 3 || slug.length > 48) return { ok: false, reason: '长度需为 3 ~ 48 个字符' };
  if (!SLUG_PATTERN.test(slug)) {
    return { ok: false, reason: '只能包含小写字母、数字与中划线，且首尾不能为中划线' };
  }
  if (slug.includes('--')) return { ok: false, reason: '不能包含连续的中划线' };
  if (/^\d+$/.test(slug)) return { ok: false, reason: '访问路径不能是纯数字' };
  if (RESERVED_SLUGS.has(slug)) return { ok: false, reason: '该路径为系统保留字，请换一个' };
  return { ok: true };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/* ------------------------------------------------------------------ */
/* 演示产物：给没有 index.html 的演示项目一键补齐静态三件套            */
/* ------------------------------------------------------------------ */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createDemoPublishedFiles(project: Project): ProjectFile[] {
  const name = escapeHtml(project.name);
  const summary = escapeHtml(project.prompt.slice(0, 96) || '这是一个用于发布流程演示的静态页面。');
  const accent = project.accent || '#F0B429';

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${name}</title>
  <link rel="stylesheet" href="./style.css" />
</head>
<body>
  <div class="glow" aria-hidden="true"></div>
  <main class="card">
    <span class="eyebrow">已发布 · 静态托管预览</span>
    <h1>${name}</h1>
    <p class="lede">${summary}</p>
    <div class="actions">
      <button id="cta" class="cta" type="button">开始体验</button>
      <span id="hint" class="hint">页面已通过发布快照托管</span>
    </div>
    <footer>由闪搭 FlashForge 发布 · 原型演示页面</footer>
  </main>
  <script src="./app.js"></script>
</body>
</html>
`;

  const css = `:root { --accent: ${accent}; }
* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 32px 16px;
  background: #0c0c10;
  color: #f5f4ef;
  font-family: "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
}
.glow {
  position: fixed;
  inset: -20vh -10vw auto;
  height: 60vh;
  background: radial-gradient(closest-side, color-mix(in srgb, var(--accent) 34%, transparent), transparent);
  filter: blur(40px);
  pointer-events: none;
}
.card {
  position: relative;
  width: min(560px, 100%);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 20px;
  background: rgba(20, 20, 26, 0.82);
  padding: 40px 36px 28px;
  box-shadow: 0 30px 80px -40px rgba(0, 0, 0, 0.9);
}
.eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--accent);
}
h1 { margin: 14px 0 10px; font-size: 34px; line-height: 1.15; letter-spacing: -0.02em; }
.lede { margin: 0; font-size: 14px; line-height: 1.8; color: rgba(245, 244, 239, 0.7); }
.actions { display: flex; align-items: center; gap: 14px; margin-top: 26px; flex-wrap: wrap; }
.cta {
  border: 0;
  border-radius: 10px;
  background: var(--accent);
  color: #14100a;
  font-size: 14px;
  font-weight: 700;
  padding: 11px 22px;
  cursor: pointer;
}
.cta:hover { filter: brightness(1.06); }
.hint { font-size: 12px; color: rgba(245, 244, 239, 0.55); }
footer {
  margin-top: 30px;
  padding-top: 16px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 11px;
  color: rgba(245, 244, 239, 0.4);
}
`;

  const js = `const button = document.getElementById('cta');
const hint = document.getElementById('hint');
let count = 0;
button?.addEventListener('click', () => {
  count += 1;
  if (hint) hint.textContent = '交互正常 · 已点击 ' + count + ' 次';
});
`;

  return [
    { path: 'index.html', language: 'html', content: html },
    { path: 'style.css', language: 'css', content: css },
    { path: 'app.js', language: 'javascript', content: js },
  ];
}

/* ------------------------------------------------------------------ */
/* 真实 API 客户端：与《应用发布功能技术方案》§6.2 一一对应            */
/* ------------------------------------------------------------------ */

const BASE = '/api/v1/publish';

export interface SiteDetail {
  site: PublishedSite;
  versions: PublishedVersion[];
}

export interface PublishInput {
  title?: string;
  slug?: string;
  visibility?: PublishVisibility;
  note?: string;
}

export interface PublishSettingsInput {
  title?: string;
  slug?: string;
  visibility?: PublishVisibility;
}

export interface PublishResult {
  site: PublishedSite;
  version: PublishedVersion;
  created: boolean;
  /** 草稿内容与当前上线版本一致，未产生新版本（仅刷新发布时间）。 */
  unchanged: boolean;
  /** 草稿内容命中某个历史版本：指针移回该版本，不产生新版本号（v0.3「取消回滚」）。 */
  cancelledRollback: boolean;
  url: string;
}

export interface SlugAvailability {
  slug: string;
  available: boolean;
  reason?: string;
}

export class PublishApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'PublishApiError';
    this.status = status;
  }
}

/* 服务端 DTO（snake_case）→ 前端模型（camelCase），约定见 §6.2 */

interface SiteRow {
  project_id: number;
  project_name: string;
  project_exists: boolean;
  slug: string;
  url: string;
  title: string;
  status: string;
  visibility: string;
  current_version: number | null;
  published_at: string | null;
  has_unpublished_changes: boolean;
  version_count: number;
  created_at: string | null;
}

interface VersionRow {
  version: number;
  file_count: number;
  total_bytes: number;
  entry_path: string;
  note: string | null;
  created_at: string | null;
  current: boolean;
}

function notify() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(PUBLISH_EVENT));
}

/** 服务端时间统一按 UTC 解析。 */
function toMillis(value: string | null | undefined): number | null {
  if (!value) return null;
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`;
  const time = Date.parse(iso);
  return Number.isNaN(time) ? null : time;
}

function toSite(row: SiteRow): PublishedSite {
  return {
    projectId: String(row.project_id),
    projectName: row.project_name,
    projectExists: Boolean(row.project_exists),
    slug: row.slug,
    url: row.url,
    title: row.title,
    status: (row.status as PublishStatus) || 'active',
    visibility: row.visibility === 'public' ? 'public' : 'unlisted',
    currentVersion: row.current_version ?? 0,
    publishedAt: toMillis(row.published_at),
    hasUnpublishedChanges: Boolean(row.has_unpublished_changes),
    versionCount: row.version_count ?? 0,
  };
}

function toVersion(row: VersionRow): PublishedVersion {
  return {
    version: row.version,
    fileCount: row.file_count,
    totalBytes: row.total_bytes,
    createdAt: toMillis(row.created_at) ?? Date.now(),
    current: Boolean(row.current),
    entryPath: row.entry_path || 'index.html',
    note: row.note ?? null,
  };
}

function statusOf(error: unknown): number | undefined {
  const e = error as { status?: number; response?: { status?: number } };
  return e?.response?.status ?? e?.status;
}

function apiErrorText(error: unknown): string {
  const e = error as {
    data?: { detail?: unknown };
    response?: { data?: { detail?: unknown } };
    message?: string;
  };
  const detail = e?.data?.detail ?? e?.response?.data?.detail;
  if (typeof detail === 'string' && detail) return detail;
  const message = e?.message;
  if (message && message !== 'Failed to fetch' && !message.startsWith('Request failed with status code')) {
    return message;
  }
  return '发布请求失败，请稍后重试';
}

async function request<T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  data?: unknown,
): Promise<T> {
  try {
    // apiCall.invoke：GET/DELETE 的 data 会转成 query 参数，POST/PATCH 作为 JSON body
    const response = await client.apiCall.invoke({ url: `${BASE}${path}`, method, data });
    return (response as { data?: T } | null)?.data as T;
  } catch (error) {
    throw new PublishApiError(statusOf(error) ?? 0, apiErrorText(error));
  }
}

export const publishApi = {
  async list(): Promise<PublishedSite[]> {
    const data = await request<{ items?: SiteRow[] }>('/sites', 'GET');
    return (data?.items ?? []).map(toSite);
  },

  /** 未发布返回 null（后端 404），其它错误继续抛出。 */
  async get(projectId: string): Promise<SiteDetail | null> {
    try {
      const data = await request<{ site: SiteRow; versions?: VersionRow[] }>(
        `/projects/${projectId}`,
        'GET',
      );
      if (!data?.site) return null;
      return { site: toSite(data.site), versions: (data.versions ?? []).map(toVersion) };
    } catch (error) {
      if (error instanceof PublishApiError && error.status === 404) return null;
      throw error;
    }
  },

  async publish(projectId: string, input: PublishInput): Promise<PublishResult> {
    const data = await request<{
      site: SiteRow;
      version: VersionRow;
      created: boolean;
      unchanged: boolean;
      cancelled_rollback?: boolean;
      url?: string;
    }>(`/projects/${projectId}/publish`, 'POST', input);
    notify();
    return {
      site: toSite(data.site),
      version: toVersion(data.version),
      created: Boolean(data.created),
      unchanged: Boolean(data.unchanged),
      cancelledRollback: Boolean(data.cancelled_rollback),
      url: data.url ?? data.site.url,
    };
  },

  async updateSettings(projectId: string, input: PublishSettingsInput): Promise<PublishedSite> {
    const data = await request<SiteRow>(`/projects/${projectId}`, 'PATCH', input);
    notify();
    return toSite(data);
  },

  async rollback(projectId: string, version: number): Promise<PublishedSite> {
    const data = await request<SiteRow>(`/projects/${projectId}/rollback`, 'POST', { version });
    notify();
    return toSite(data);
  },

  /** 恢复为草稿：服务端直接用该版本覆盖 projects.files_json（不改上线指针）。 */
  async restore(
    projectId: string,
    version: number,
  ): Promise<{ project: Project; site: PublishedSite }> {
    const data = await request<{ project: ProjectRow; site: SiteRow }>(
      `/projects/${projectId}/restore`,
      'POST',
      { version },
    );
    notify();
    return { project: projectFromRow(data.project), site: toSite(data.site) };
  },

  async unpublish(projectId: string): Promise<PublishedSite> {
    const data = await request<SiteRow>(`/projects/${projectId}/unpublish`, 'POST');
    notify();
    return toSite(data);
  },

  /** 仅当源项目已删除时可用：物理删除站点与版本，释放 slug。 */
  async deleteSite(projectId: string): Promise<void> {
    await request<void>(`/projects/${projectId}/site`, 'DELETE');
    notify();
  },

  async slugAvailable(slug: string, projectId?: string): Promise<SlugAvailability> {
    const data = await request<{ slug: string; available: boolean; reason?: string | null }>(
      '/slug-available',
      'GET',
      projectId ? { slug, project_id: projectId } : { slug },
    );
    return { slug: data.slug, available: Boolean(data.available), reason: data.reason ?? undefined };
  },
};
