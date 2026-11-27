import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";

/**
 * 模型 Profile 注册表：DeepSeek 默认，多模型可扩展。
 *
 * 扩展新 provider（通义 / Ollama / 自建网关）只需：
 *   1) 加一条 Profile（baseURL + apiKeyEnv + 默认模型名）
 *   2) 在 resolveProfile 的 provider 分支里换 createOpenAI 的 baseURL/apiKey
 * 循环、工具、事件协议完全不用改。
 */
export interface ModelProfile {
  id: string;
  label: string;
  /** 从哪个 env 取 key */
  apiKeyEnv: string;
  /** 从哪个 env 取 baseURL */
  baseURLEnv: string;
  /** 默认 baseURL（env 未设置时） */
  defaultBaseURL: string;
  /** 从哪个 env 取模型名 */
  modelEnv: string;
  /** 默认模型名 */
  defaultModel: string;
}

export const DEFAULT_PROFILE_ID = "atom-pro";

const PROFILES: ModelProfile[] = [
  {
    id: "atom-pro",
    label: "Atom Pro（DeepSeek 主力生成）",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    baseURLEnv: "DEEPSEEK_BASE_URL",
    defaultBaseURL: "https://api.deepseek.com/v1",
    modelEnv: "MODEL_ATOM_PRO",
    defaultModel: "deepseek-chat",
  },
  {
    id: "atom-flash",
    label: "Atom Flash（快速小改动，M2 接更快模型）",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    baseURLEnv: "DEEPSEEK_BASE_URL",
    defaultBaseURL: "https://api.deepseek.com/v1",
    modelEnv: "MODEL_ATOM_FLASH",
    defaultModel: "deepseek-chat",
  },
  {
    id: "atom-reason",
    label: "Atom Reason（DeepSeek 推理模型）",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    baseURLEnv: "DEEPSEEK_BASE_URL",
    defaultBaseURL: "https://api.deepseek.com/v1",
    modelEnv: "MODEL_ATOM_REASON",
    defaultModel: "deepseek-reasoner",
  },
];

export function listProfiles(): Array<{ id: string; label: string; model: string }> {
  return PROFILES.map((p) => ({
    id: p.id,
    label: p.label,
    model: process.env[p.modelEnv] || p.defaultModel,
  }));
}

export function getProfile(profileId?: string): ModelProfile {
  const id = profileId || process.env.DEFAULT_MODEL_PROFILE || DEFAULT_PROFILE_ID;
  const profile = PROFILES.find((p) => p.id === id);
  if (!profile) {
    throw new Error(
      `未知模型 profile: ${id}，可用: ${PROFILES.map((p) => p.id).join(", ")}`,
    );
  }
  return profile;
}

export interface ResolvedModel {
  model: LanguageModel;
  profileId: string;
  modelName: string;
  /** baseURL 的 host（日志用；不暴露完整 URL 与 key） */
  baseURLHost: string;
}

/**
 * 解析为 AI SDK 模型实例。
 * 用 createOpenAI(...).chat(name) 强制走 /chat/completions
 * （DeepSeek 不支持 OpenAI 的 responses API）。
 */
export function resolveModel(profileId?: string): ResolvedModel {
  const profile = getProfile(profileId);
  const apiKey = process.env[profile.apiKeyEnv];
  if (!apiKey) {
    throw new Error(
      `缺少 ${profile.apiKeyEnv}。请在 agent-core/.env 中配置（参考 .env.example），或在环境变量中设置。`,
    );
  }
  const baseURL = process.env[profile.baseURLEnv] || profile.defaultBaseURL;
  const modelName = process.env[profile.modelEnv] || profile.defaultModel;

  // 日志只记 host：完整 baseURL 的 query 可能带 token
  let baseURLHost = baseURL;
  try {
    baseURLHost = new URL(baseURL).host || baseURL;
  } catch {
    // 非法 URL 保留原值，交给下游 provider 报错
  }

  const provider = createOpenAI({ baseURL, apiKey });
  return { model: provider.chat(modelName), profileId: profile.id, modelName, baseURLHost };
}
