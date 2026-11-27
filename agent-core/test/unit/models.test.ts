import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PROFILE_ID, getProfile, listProfiles, resolveModel } from "../../src/models";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("listProfiles / getProfile", () => {
  it("默认列出 3 个 profile 及其默认模型名", () => {
    const profiles = listProfiles();
    expect(profiles.map((p) => p.id)).toEqual(["atom-pro", "atom-flash", "atom-reason"]);
    expect(profiles.map((p) => p.model)).toEqual(["deepseek-chat", "deepseek-chat", "deepseek-reasoner"]);
  });

  it("MODEL_* env 覆盖 profile 展示的模型名", () => {
    vi.stubEnv("MODEL_ATOM_PRO", "deepseek-v9");
    expect(listProfiles().find((p) => p.id === "atom-pro")?.model).toBe("deepseek-v9");
  });

  it("缺省 profile 为 atom-pro；DEFAULT_MODEL_PROFILE 可覆盖", () => {
    vi.stubEnv("DEFAULT_MODEL_PROFILE", undefined);
    expect(getProfile().id).toBe(DEFAULT_PROFILE_ID);
    vi.stubEnv("DEFAULT_MODEL_PROFILE", "atom-flash");
    expect(getProfile().id).toBe("atom-flash");
    expect(getProfile("atom-reason").id).toBe("atom-reason");
  });

  it("未知 profile → 可读错误并列出可用值", () => {
    expect(() => getProfile("gpt")).toThrow(/未知模型 profile: gpt/);
    expect(() => getProfile("gpt")).toThrow(/atom-pro, atom-flash, atom-reason/);
  });
});

describe("resolveModel", () => {
  it("缺少 API key → 报错提示配置项", () => {
    vi.stubEnv("DEEPSEEK_API_KEY", undefined);
    expect(() => resolveModel()).toThrow(/缺少 DEEPSEEK_API_KEY/);
  });

  it("返回 profileId 与模型名；MODEL_ATOM_PRO 覆盖生效", () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
    vi.stubEnv("MODEL_ATOM_PRO", "deepseek-v9");
    const resolved = resolveModel();
    expect(resolved.profileId).toBe("atom-pro");
    expect(resolved.modelName).toBe("deepseek-v9");
    expect(resolved.model).toBeDefined();
  });

  it("DEEPSEEK_BASE_URL 可注入（不落默认域名）", () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
    vi.stubEnv("DEEPSEEK_BASE_URL", "http://127.0.0.1:9999/v1");
    expect(() => resolveModel("atom-flash")).not.toThrow();
  });

  it("显式 profileId 优先于 env 默认值", () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
    vi.stubEnv("DEFAULT_MODEL_PROFILE", "atom-flash");
    expect(resolveModel("atom-reason").profileId).toBe("atom-reason");
  });
});
