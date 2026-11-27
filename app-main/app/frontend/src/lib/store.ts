import { client } from './api';
import { createProject } from './generator';
import type { BuildStep, ChatMessage, ModelId, Project, ProjectFile, ProjectKind } from './types';

/** Fired after any project mutation so lists (e.g. the sidebar) can refresh. */
export const STORE_EVENT = 'atomforge:store-change';

/** Prompt typed on the signed-out landing page, carried into the workbench after login. */
export const PENDING_PROMPT_KEY = 'atomforge.pendingPrompt';

export interface ProjectStore {
  list: () => Promise<Project[]>;
  get: (id: string) => Promise<Project | undefined>;
  /** Creates the project if it has no server id yet, otherwise updates it. Returns the saved project. */
  save: (project: Project) => Promise<Project>;
  /**
   * 只改项目名称，返回更新后的项目。
   * 单独走局部更新，避免拿列表里的旧快照整条回写、覆盖最新的 files / messages。
   */
  rename: (id: string, name: string) => Promise<Project>;
  remove: (id: string) => Promise<void>;
}

function notify() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(STORE_EVENT));
}

/* ------------------------------------------------------------------ */
/* Guest workspace: browser localStorage                               */
/* ------------------------------------------------------------------ */

const GUEST_KEY = 'atomforge.projects.v1:guest';
let guestSeeded = false;

function isProject(value: unknown): value is Project {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<Project>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.name === 'string' &&
    typeof candidate.kind === 'string' &&
    Array.isArray(candidate.files) &&
    Array.isArray(candidate.steps)
  );
}

const SEED_PROMPTS = [
  '做一个 SaaS 营收分析看板，包含月度趋势折线图、渠道占比、核心指标卡和最近活动列表，支持切换最近 7 / 30 / 90 天。',
  '做一个精品咖啡豆线上小店，展示 6 款咖啡豆商品，可以加入购物车、修改数量并结算，带运费计算和订单确认。',
  '做一个双人井字棋小游戏，两名玩家轮流落子，实时判定胜负或平局，显示比分并提供重新开始按钮。',
];

function writeGuest(projects: Project[]) {
  try {
    window.localStorage.setItem(GUEST_KEY, JSON.stringify(projects));
  } catch {
    // storage may be unavailable (private mode); the in-memory result still renders
  }
}

function seedGuest(): Project[] {
  if (guestSeeded) return [];
  guestSeeded = true;
  const now = Date.now();
  const projects = SEED_PROMPTS.map((prompt, index) => {
    const offset = (index + 1) * 1000 * 60 * 37;
    return {
      ...createProject(prompt, 'atom-pro'),
      id: `demo_${index + 1}`,
      createdAt: now - offset * 6,
      updatedAt: now - offset,
    };
  });
  writeGuest(projects);
  return projects;
}

function readGuest(): Project[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(GUEST_KEY);
    if (!raw) return seedGuest();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return seedGuest();
    return parsed.filter(isProject).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return seedGuest();
  }
}

const guestStore: ProjectStore = {
  async list() {
    return readGuest();
  },
  async get(id) {
    return readGuest().find((project) => project.id === id);
  },
  async save(project) {
    const saved = { ...project, updatedAt: Date.now() };
    writeGuest([saved, ...readGuest().filter((item) => item.id !== project.id)]);
    notify();
    return saved;
  },
  async rename(id, name) {
    const projects = readGuest();
    const target = projects.find((item) => item.id === id);
    if (!target) throw new Error('项目不存在或已被删除');
    const saved = { ...target, name, updatedAt: Date.now() };
    writeGuest([saved, ...projects.filter((item) => item.id !== id)]);
    notify();
    return saved;
  },
  async remove(id) {
    writeGuest(readGuest().filter((project) => project.id !== id));
    notify();
  },
};

/* ------------------------------------------------------------------ */
/* Signed-in workspace: server `projects` table (per-user rows)        */
/* ------------------------------------------------------------------ */

export interface ProjectRow {
  id: number;
  name: string;
  prompt: string;
  kind: string;
  accent: string;
  model: string;
  files_json: string;
  messages_json: string;
  steps_json: string;
  tokens: number;
  created_at?: string | null;
  updated_at?: string | null;
}

function parseList<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? (value as T[]) : [];
  } catch {
    return [];
  }
}

/** Server timestamps are UTC; naive ISO strings would otherwise be parsed as local time. */
export function parseTime(value: string | null | undefined, fallback: number): number {
  if (!value) return fallback;
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`;
  const time = Date.parse(iso);
  return Number.isNaN(time) ? fallback : time;
}

export function projectFromRow(row: ProjectRow): Project {
  const createdAt = parseTime(row.created_at, Date.now());
  return {
    id: String(row.id),
    name: row.name,
    prompt: row.prompt,
    kind: row.kind as ProjectKind,
    accent: row.accent,
    model: row.model as ModelId,
    createdAt,
    updatedAt: parseTime(row.updated_at, createdAt),
    files: parseList<ProjectFile>(row.files_json),
    messages: parseList<ChatMessage>(row.messages_json),
    steps: parseList<BuildStep>(row.steps_json),
    tokens: row.tokens,
  };
}

function toPayload(project: Project) {
  return {
    name: project.name,
    prompt: project.prompt,
    kind: project.kind,
    accent: project.accent,
    model: project.model,
    files_json: JSON.stringify(project.files),
    messages_json: JSON.stringify(project.messages),
    steps_json: JSON.stringify(project.steps),
    tokens: project.tokens,
  };
}

const isServerId = (id: string) => /^\d+$/.test(id);

function errorMessage(error: unknown, fallback: string): string {
  const e = error as { data?: { detail?: string }; response?: { data?: { detail?: string } }; message?: string };
  return e?.data?.detail || e?.response?.data?.detail || e?.message || fallback;
}

const serverStore: ProjectStore = {
  async list() {
    try {
      const response = await client.entities.projects.query({ query: {}, sort: '-updated_at', limit: 200 });
      const items = (response?.data?.items ?? []) as ProjectRow[];
      return items.map(projectFromRow);
    } catch (error) {
      throw new Error(errorMessage(error, '无法加载项目列表'));
    }
  },
  async get(id) {
    if (!isServerId(id)) return undefined;
    try {
      const response = await client.entities.projects.get({ id });
      return response?.data ? projectFromRow(response.data as ProjectRow) : undefined;
    } catch (error) {
      const status = (error as { status?: number; response?: { status?: number } })?.response?.status
        ?? (error as { status?: number })?.status;
      if (status === 404) return undefined;
      throw new Error(errorMessage(error, '无法加载项目'));
    }
  },
  async save(project) {
    try {
      const response = isServerId(project.id)
        ? await client.entities.projects.update({ id: project.id, data: toPayload(project) })
        : await client.entities.projects.create({ data: toPayload(project) });
      notify();
      return projectFromRow(response.data as ProjectRow);
    } catch (error) {
      throw new Error(errorMessage(error, '保存项目失败'));
    }
  },
  async rename(id, name) {
    if (!isServerId(id)) throw new Error('项目不存在或已被删除');
    try {
      // 只发 name：后端按 exclude_unset 局部更新，files / messages 等字段保持最新
      const response = await client.entities.projects.update({ id, data: { name } });
      notify();
      return projectFromRow(response.data as ProjectRow);
    } catch (error) {
      throw new Error(errorMessage(error, '重命名失败'));
    }
  },
  async remove(id) {
    try {
      await client.entities.projects.delete({ id });
      notify();
    } catch (error) {
      throw new Error(errorMessage(error, '删除项目失败'));
    }
  },
};

/** Signed-in users persist to the server; guests keep a browser-local workspace. */
export function projectStore(signedIn: boolean): ProjectStore {
  return signedIn ? serverStore : guestStore;
}

export function relativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const minute = 60_000;
  const hour = minute * 60;
  const day = hour * 24;

  if (diff < minute) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < day * 30) return `${Math.floor(diff / day)} 天前`;
  return new Date(timestamp).toLocaleDateString('zh-CN');
}

export function formatDateTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
