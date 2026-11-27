import { useCallback, useEffect, useRef, useState } from 'react';

/** 流式刷新窗口（ms）：合并逐 token 的 setState，降低 Markdown 全量重解析次数 */
const DEFAULT_INTERVAL = 80;

export interface StreamTextHandle {
  /** 已刷新到 UI 的文本（节流后的值，不保证包含最后一帧） */
  text: string;
  /** 追加增量：缓冲在 ref，按窗口批量刷新；首个增量立即上屏 */
  append: (delta: string) => void;
  /** 清空缓冲与 UI */
  reset: () => void;
  /** 取走完整缓冲并清空（旁白迁移进步骤卡片时使用） */
  take: () => string;
}

/**
 * 流式文本节流：逐 token 的 setState 会让 Markdown 全文重解析变成 O(n²)，
 * 这里把增量缓冲在 ref，按固定窗口批量刷新；首 token 立即上屏，保证"开始输出"的即时感。
 * 不用 rAF：后台标签页 rAF 会被暂停，导致内容停更。
 */
export function useStreamText(intervalMs = DEFAULT_INTERVAL): StreamTextHandle {
  const [text, setText] = useState('');
  const bufferRef = useRef('');
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const take = useCallback(() => {
    clearTimer();
    const value = bufferRef.current;
    bufferRef.current = '';
    setText('');
    return value;
  }, [clearTimer]);

  const reset = useCallback(() => {
    take();
  }, [take]);

  const append = useCallback(
    (delta: string) => {
      if (!delta) return;
      const isFirst = bufferRef.current.length === 0;
      bufferRef.current += delta;
      if (isFirst) {
        setText(bufferRef.current);
        return;
      }
      if (timerRef.current !== null) return;
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setText(bufferRef.current);
      }, intervalMs);
    },
    [intervalMs],
  );

  // 卸载时清掉未触发的刷新，避免对已卸载组件 setState
  useEffect(() => clearTimer, [clearTimer]);

  return { text, append, reset, take };
}
