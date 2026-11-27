import type { BuildStep } from './types';

/** 句段切分：按句末标点与换行断开，保留内容本身 */
const SENTENCE_SPLIT = /(?<=[。！？!?])\s*|\n+/;
/** 单句回声的最小长度：太短的巧合（如「已完成」）不算 */
const MIN_ECHO_LEN = 8;
/** 判定为回声的覆盖率阈值：旁白与结论混排时仍有相当比例落在 note 上 */
const COVERAGE_THRESHOLD = 0.35;
/** 命中句子的最小公共片段长度 */
const MIN_RUN = 6;

/** 归一化：去掉空白与标点，便于「同一句话」的比较 */
function normalize(text: string): string {
  return text.replace(/[\s，。！？；：、,.!?;:…—–'"“”‘’()（）]+/g, '');
}

/**
 * 归一化文本与旁白集合的最长公共片段长度。
 * 返回 ≤0 表示没有共同片段；用于识别「这句话有一半来自旁白」的情况。
 */
function maxSharedRun(key: string, haystack: string): number {
  if (!key || !haystack) return 0;
  if (haystack.includes(key)) return key.length;
  const limit = Math.min(key.length, 24);
  for (let len = limit; len >= MIN_RUN; len -= 1) {
    for (let start = 0; start + len <= key.length; start += 1) {
      if (haystack.includes(key.slice(start, start + len))) return len;
    }
  }
  return 0;
}

/**
 * 历史消息的正文兜底：旧版网关把 done.summary（模型整轮文字）写进了 content，
 * 于是「过程」又以文字形式重复了一遍。判据：content 与步骤 note 存在足够重叠。
 *
 * - 单句：整句就是某条 note（≥8 字）→ 回声
 * - 多句：至少 2 句与 note 有 ≥6 字公共片段，且公共片段总长 ≥ 全句长 35% → 回声
 *
 * 只对历史数据生效：新版正文是「最后一个工具之后的结论」或确定性文案，不会命中。
 */
export function isNarrationEcho(content: string, steps?: BuildStep[]): boolean {
  if (!steps || steps.length === 0) return false;
  if (!content.trim()) return false;

  const notesText = steps
    .map((step) => normalize(step.note ?? ''))
    .filter((note) => note.length >= MIN_RUN)
    .join('\n');
  if (!notesText) return false;

  const parts = content
    .split(SENTENCE_SPLIT)
    .map((part) => normalize(part))
    .filter((part) => part.length >= 4);
  if (parts.length === 0) return false;

  // 单句回声：整句等于（或包含于）某条旁白，如「项目里已有较完整的搜索功能，我来检查它是否完整可用。」
  if (parts.length === 1) {
    const only = parts[0];
    return only.length >= MIN_ECHO_LEN && notesText.includes(only);
  }

  let covered = 0;
  let total = 0;
  let hitParts = 0;
  for (const part of parts) {
    total += part.length;
    const run = maxSharedRun(part, notesText);
    if (run >= Math.min(MIN_RUN, part.length)) {
      hitParts += 1;
      covered += run;
    }
  }
  return hitParts >= 2 && total > 0 && covered / total >= COVERAGE_THRESHOLD;
}
