import { describe, expect, it } from "vitest";
import { redactSecrets } from "../../src/util/redact";

describe("redactSecrets: sk- 前缀密钥", () => {
  it("DeepSeek/OpenAI 裸 Key → 掩码，前缀保留供排查", () => {
    expect(redactSecrets("Incorrect API key provided: sk-abc123def456ghi789")).toBe(
      "Incorrect API key provided: sk-***",
    );
  });

  it("sk-proj- 变体在 URL query 中也被替换", () => {
    const out = redactSecrets("GET https://api.example.com/v1?api_key=sk-proj-XYZ123456789 failed");
    expect(out).toContain("sk-***");
    expect(out).not.toContain("XYZ123456789");
  });

  it("主体不足 8 位的普通词不误伤", () => {
    expect(redactSecrets("sk-learn is a python library")).toBe("sk-learn is a python library");
  });
});

describe("redactSecrets: 请求头与键值对", () => {
  it("Bearer token", () => {
    expect(redactSecrets("header Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig")).toBe(
      "header Authorization: Bearer ***",
    );
  });

  it('JSON 错误体中的 "api_key"', () => {
    expect(redactSecrets('{"error":"bad key","api_key":"0f9e8d7c6b5a4321"}')).toBe(
      '{"error":"bad key","api_key":"***"}',
    );
  });

  it("header 形态的 api-key", () => {
    expect(redactSecrets("api-key: 1a2b3c4d5e6f")).toBe("api-key: ***");
  });

  it("env 形态 DEEPSEEK_API_KEY=... 的值不泄露", () => {
    expect(redactSecrets("DEEPSEEK_API_KEY=0123456789abcdef")).toBe("DEEPSEEK_API_KEY=***");
  });

  it("混合错误体：所有密钥形态都被替换", () => {
    const raw =
      "401: Authorization: Bearer abcdefgh12345678, provided key sk-live0123456789ab, query api_key=zzzzzzzz9999";
    const out = redactSecrets(raw);
    expect(out).not.toMatch(/abcdefgh12345678|sk-live0123456789ab|zzzzzzzz9999/);
  });
});

describe("redactSecrets: 稳定性", () => {
  it("幂等：对已脱敏文本再次执行不变", () => {
    const once = redactSecrets("key sk-abc123def456 and api_key=0123456789abcdef");
    expect(redactSecrets(once)).toBe(once);
  });

  it("不含密钥的错误信息原样返回", () => {
    const msg = "Error: 工作区不存在: demo-app (404)";
    expect(redactSecrets(msg)).toBe(msg);
  });
});
