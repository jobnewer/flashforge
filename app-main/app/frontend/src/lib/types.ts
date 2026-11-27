export type ProjectKind = 'dashboard' | 'storefront' | 'landing' | 'game' | 'tracker';

export type BuildAgentRole = '产品' | '架构' | '工程' | '测试';

export type ModelId = 'atom-pro';

export interface BuildStep {
  id: string;
  agent: BuildAgentRole;
  label: string;
  detail: string;
  durationMs: number;
  /** 工具执行结果是否成功；历史数据可能缺失（视为成功） */
  ok?: boolean;
  /** 这一步开始前的旁白（网关按工具边界归属）；历史数据没有该字段 */
  note?: string;
}

export interface ProjectFile {
  path: string;
  language: string;
  content: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  at: number;
  /** 该轮 Agent 的操作过程（仅 assistant 消息；早期历史消息没有该字段） */
  steps?: BuildStep[];
  /** 该轮实际消耗的 tokens（仅 assistant 消息；早期历史消息没有该字段） */
  tokens?: number;
  /** 渲染口径版本：2 = 正文只放结论（agent-core 补收尾总结后写入）；缺省为旧数据 */
  v?: number;
}

export interface Project {
  id: string;
  name: string;
  prompt: string;
  kind: ProjectKind;
  accent: string;
  model: ModelId;
  createdAt: number;
  updatedAt: number;
  files: ProjectFile[];
  messages: ChatMessage[];
  steps: BuildStep[];
  tokens: number;
}

export interface Template {
  id: string;
  kind: ProjectKind;
  name: string;
  tagline: string;
  prompt: string;
  accent: string;
}

/* ------------------------------------------------------------------ */
/* 应用发布（Publish）—— 与《应用发布功能技术方案》§7.5 对齐           */
/* ------------------------------------------------------------------ */

export type PublishVisibility = 'public' | 'unlisted';

export type PublishStatus = 'active' | 'offline' | 'suspended';

export interface PublishedSite {
  projectId: string;
  projectName: string;
  projectExists: boolean;
  slug: string;
  url: string;
  title: string;
  status: PublishStatus;
  visibility: PublishVisibility;
  currentVersion: number;
  publishedAt: number | null;
  hasUnpublishedChanges: boolean;
  /** 站点版本总数（管理页展示「共 N 个版本」） */
  versionCount: number;
}

export interface PublishedVersion {
  version: number;
  fileCount: number;
  totalBytes: number;
  createdAt: number;
  /** 是否指向当前上线版本 */
  current: boolean;
  entryPath: string;
  note?: string | null;
}

/* ------------------------------------------------------------------ */
/* 项目历史版本（草稿域）—— 与《项目历史版本功能技术方案》§8.1 对齐     */
/* ------------------------------------------------------------------ */

/** 产出来源：首版创建 / Agent 迭代 / 手动保存 / 恢复生成 */
export type VersionChangeSource = 'create' | 'agent' | 'manual' | 'rollback';

/** 版本列表项（不含文件内容，文件走 detail 接口） */
export interface ProjectVersion {
  version: number;
  createdAt: number;
  changeSource: VersionChangeSource;
  changeSummary: string;
  /** 提交人展示名：触发该版本的用户名；访客/系统场景为「访客」「系统」 */
  createdBy: string;
  fileCount: number;
  totalBytes: number;
  /** 是否对应当前项目状态 */
  current: boolean;
}

/** 版本详情（含不可变快照文件） */
export interface ProjectVersionDetail extends ProjectVersion {
  files: ProjectFile[];
}

export interface ModelOption {
  id: ModelId;
  name: string;
  description: string;
  speed: number;
}

export const MODELS: ModelOption[] = [
  {
    id: 'atom-pro',
    name: 'deepseek-flash',
    description: '当前唯一可用模型，通用任务均衡',
    speed: 1,
  },
];

export const KIND_LABEL: Record<ProjectKind, string> = {
  dashboard: '数据看板',
  storefront: '电商店铺',
  landing: '产品落地页',
  game: '小游戏',
  tracker: '习惯追踪',
};

export const KIND_ACCENT: Record<ProjectKind, string> = {
  dashboard: '#6EA8FE',
  storefront: '#E9A06B',
  landing: '#F0B429',
  game: '#B9A2FF',
  tracker: '#6EE7B7',
};

export const TEMPLATES: Template[] = [
  {
    id: 'tpl-revenue',
    kind: 'dashboard',
    name: '营收分析看板',
    tagline: '带趋势图与渠道拆分的运营看板',
    prompt: '做一个 SaaS 营收分析看板，包含月度趋势折线图、渠道占比、核心指标卡和最近活动列表，数据用示例数据填充，支持切换最近 7 / 30 / 90 天。',
    accent: '#6EA8FE',
  },
  {
    id: 'tpl-coffee',
    kind: 'storefront',
    name: '精品咖啡店',
    tagline: '商品网格、购物车与结算流程',
    prompt: '做一个精品咖啡豆线上小店，展示 6 款咖啡豆商品，可以加入购物车、修改数量并结算，带运费计算和订单确认。',
    accent: '#E9A06B',
  },
  {
    id: 'tpl-launch',
    kind: 'landing',
    name: '产品发布页',
    tagline: '首屏卖点、特性区与订阅表单',
    prompt: '为一款团队协作工具做产品发布落地页，包含首屏标题、三个核心特性、价格方案和邮箱订阅表单，风格简洁有科技感。',
    accent: '#F0B429',
  },
  {
    id: 'tpl-tic-tac-toe',
    kind: 'game',
    name: '井字棋对战',
    tagline: '可双人对弈、判定胜负并重开',
    prompt: '做一个双人井字棋小游戏，两名玩家轮流落子，实时判定胜负或平局，显示比分并提供重新开始按钮。',
    accent: '#B9A2FF',
  },
  {
    id: 'tpl-habit',
    kind: 'tracker',
    name: '每日习惯追踪',
    tagline: '勾选打卡、连续天数与进度',
    prompt: '做一个每日习惯追踪应用，可以添加习惯、每天打卡勾选、查看连续天数，并显示今日完成进度。',
    accent: '#6EE7B7',
  },
];