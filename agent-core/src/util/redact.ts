/**
 * 密钥脱敏（阶段 0 安全基线，见 tech-doc/AI密钥安全管理技术方案.md 4.2）。
 *
 * 仅用于出站错误信息：上游 provider 的错误体 / URL / 请求头可能携带
 * API Key，经 SSE error 事件回显到前端日志或浏览器控制台。
 * 覆盖三类常见形态：
 *   - sk- 前缀密钥（DeepSeek / OpenAI，含 sk-proj- 变体）
 *   - Authorization: Bearer <token>
 *   - api_key / token 等键值对（含 URL query 形态）
 *
 * 注意：不对 text 事件（模型产出）做替换，避免误伤用户生成内容。
 */

const PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  // sk-xxx：主体要求 ≥8 位，避免误伤 "sk-learn" 一类普通词
  [/sk-[A-Za-z0-9_-]{8,}/g, "sk-***"],
  // Authorization: Bearer xxx
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer ***"],
  // api_key=xxx / "apiKey": "xxx" / api-key: xxx / access_token=xxx
  [
    /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|authorization)["']?\s*[:=]\s*["']?)[A-Za-z0-9._~+/=-]{8,}/gi,
    "$1***",
  ],
];

/** 对文本中的密钥形态做就地替换；对已脱敏文本幂等。 */
export function redactSecrets(text: string): string {
  let out = text;
  for (const [pattern, replacement] of PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}
