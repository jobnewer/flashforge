/**
 * 项目历史版本（草稿域）—— 前端数据层。
 *
 * 与《项目历史版本功能技术方案》§8.4 对齐：
 * - GET  /api/v1/projects/{id}/versions              版本列表（倒序，含 current 标记）
 * - GET  /api/v1/projects/{id}/versions/{n}          单个版本详情（含 files）
 * - POST /api/v1/projects/{id}/versions/{n}/restore  恢复到该版本（后端追加 rollback 版本）
 *
 * 自动建点全部在后端完成（创建项目建 v1、agent done 回写后按 hash 判等建点），
 * 前端只读列表与快照，恢复后由调用方 setProject 刷新当前态。
 */
import { client } from './api';
import { projectFromRow, type ProjectRow } from './store';
import type {
  Project,
  ProjectFile,
  ProjectVersion,
  ProjectVersionDetail,
  VersionChangeSource,
} from './types';

/** §7.6 强制文案：不得省略或改写成模糊表述。 */
export const VERSION_KEEP_LIMIT = 10;

export const VERSION_COPY = {
  listFootnote: '仅显示最近 10 个版本，更早的版本会自动清理。',
  restoreKeepsHistory: '该版本之后的改动仍保留在历史中，可重新应用。',
  restorePublishUnaffected: '线上已发布版本不受影响，需重新发布才会更新。',
  restoreSuccess: (version: number) => `已恢复到 v${version}；线上版本未变，如需更新请重新发布。`,
  restoreBlockedByTask: '任务运行中，暂不可恢复。',
  previewNotice: (version: number) => `正在预览 v${version}（只读）· 当前项目未改变。`,
} as const;

export const CHANGE_SOURCE_LABEL: Record<VersionChangeSource, string> = {
  create: '创建',
  agent: 'Agent',
  manual: '手动',
  rollback: '回滚',
};

/** 恢复确认框里的「由 X 生成」文案。 */
export const CHANGE_SOURCE_ORIGIN: Record<VersionChangeSource, string> = {
  create: '系统创建',
  agent: 'Agent 生成',
  manual: '手动保存',
  rollback: '回滚生成',
};

/** 提交人缺省值：服务端未记录展示名时回退（访客项目记「访客」）。 */
export const DEFAULT_VERSION_ACTOR = '访客';

/* ------------------------------------------------------------------ */
/* 真实 API 客户端                                                      */
/* ------------------------------------------------------------------ */

const BASE = '/api/v1/projects';

interface VersionRow {
  version: number;
  created_at: string | null;
  change_source: VersionChangeSource;
  change_summary: string;
  created_by: string;
  file_count: number;
  total_bytes: number;
  current: boolean;
}

interface VersionDetailRow extends VersionRow {
  files?: ProjectFile[];
}

export class ProjectVersionsApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ProjectVersionsApiError';
    this.status = status;
  }
}

/** 服务端时间统一按 UTC 解析。 */
function toMillis(value: string | null | undefined): number {
  if (!value) return Date.now();
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`;
  const time = Date.parse(iso);
  return Number.isNaN(time) ? Date.now() : time;
}

function toVersion(row: VersionRow): ProjectVersion {
  return {
    version: row.version,
    createdAt: toMillis(row.created_at),
    changeSource: row.change_source,
    changeSummary: row.change_summary,
    createdBy: row.created_by || DEFAULT_VERSION_ACTOR,
    fileCount: row.file_count,
    totalBytes: row.total_bytes,
    current: Boolean(row.current),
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
  return '版本请求失败，请稍后重试';
}

async function request<T>(path: string, method: 'GET' | 'POST', data?: unknown): Promise<T> {
  try {
    // apiCall.invoke：GET 的 data 转 query 参数，POST 作为 JSON body
    const response = await client.apiCall.invoke({ url: `${BASE}${path}`, method, data });
    return (response as { data?: T } | null)?.data as T;
  } catch (error) {
    throw new ProjectVersionsApiError(statusOf(error) ?? 0, apiErrorText(error));
  }
}

/** 草稿版本只属于已保存到账号的项目；访客本地项目（§2.3 范围外，M2 做模拟）没有历史。 */
function serverProjectId(project: Project): string | null {
  return /^\d+$/.test(project.id) ? project.id : null;
}

export const projectVersionsApi = {
  async list(project: Project): Promise<ProjectVersion[]> {
    const id = serverProjectId(project);
    if (!id) return [];
    const data = await request<{ items?: VersionRow[] }>(`/${id}/versions`, 'GET', {
      limit: VERSION_KEEP_LIMIT,
    });
    return (data?.items ?? []).map(toVersion);
  },

  async detail(project: Project, version: number): Promise<ProjectVersionDetail> {
    const id = serverProjectId(project);
    if (!id) throw new ProjectVersionsApiError(0, '访客项目暂不支持版本历史，请登录后使用');
    const data = await request<VersionDetailRow>(`/${id}/versions/${version}`, 'GET');
    return { ...toVersion(data), files: data?.files ?? [] };
  },

  /** git revert 式恢复：后端覆盖草稿并追加 rollback 版本，返回最新的项目态。 */
  async restore(project: Project, version: number): Promise<{ project: Project; version: ProjectVersion }> {
    const id = serverProjectId(project);
    if (!id) throw new ProjectVersionsApiError(0, '访客项目暂不支持版本历史，请登录后使用');
    const data = await request<{ project: ProjectRow; version: VersionRow }>(
      `/${id}/versions/${version}/restore`,
      'POST',
    );
    return { project: projectFromRow(data.project), version: toVersion(data.version) };
  },
};

/** 从快照文件里取主题色：演示项目用 AppPreview 渲染，换主题色才能看出快照差异。 */
export function accentFromFiles(files: ProjectFile[], fallback: string): string {
  const theme = files.find((file) => /(^|\/)theme\.(ts|js)$/.test(file.path));
  const themeAccent = theme?.content.match(/accent:\s*'([^']+)'/);
  if (themeAccent?.[1]) return themeAccent[1];
  const css = files.find((file) => file.language === 'css');
  const cssAccent = css?.content.match(/--accent:\s*(#[0-9a-fA-F]{3,8})/);
  return cssAccent?.[1] ?? fallback;
}
