/**
 * useStreamText 单元用例（Q-06，component project）。
 *
 * 该 hook 决定流式输出的"即时感"与重渲染成本：
 * 首帧必须立即上屏，窗口内的后续增量必须合并成一次刷新。
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useStreamText } from './useStreamText';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useStreamText', () => {
  it('首个增量立即上屏', () => {
    const { result } = renderHook(() => useStreamText(80));

    act(() => result.current.append('你'));

    expect(result.current.text).toBe('你');
  });

  it('窗口内的后续增量合并为一次刷新', () => {
    const { result } = renderHook(() => useStreamText(80));

    act(() => result.current.append('a'));
    act(() => {
      result.current.append('b');
      result.current.append('c');
    });

    // 未到窗口：UI 仍是首帧内容
    expect(result.current.text).toBe('a');

    act(() => {
      vi.advanceTimersByTime(80);
    });
    expect(result.current.text).toBe('abc');
  });

  it('窗口内多次 append 只注册一个定时器', () => {
    const { result } = renderHook(() => useStreamText(80));

    act(() => result.current.append('a'));
    act(() => {
      result.current.append('b');
      result.current.append('c');
      result.current.append('d');
    });

    expect(vi.getTimerCount()).toBe(1);
  });

  it('take 返回完整缓冲并清屏，未触发的刷新不再覆盖 UI', () => {
    const { result } = renderHook(() => useStreamText(80));

    act(() => result.current.append('hello'));
    act(() => result.current.append(' world'));

    let taken = '';
    act(() => {
      taken = result.current.take();
    });

    expect(taken).toBe('hello world');
    expect(result.current.text).toBe('');

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current.text).toBe('');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reset 等价于 take 后丢弃', () => {
    const { result } = renderHook(() => useStreamText(80));

    act(() => result.current.append('内容'));
    act(() => result.current.reset());

    expect(result.current.text).toBe('');
    act(() => result.current.append('新内容'));
    expect(result.current.text).toBe('新内容');
  });

  it('空增量被忽略，不注册定时器', () => {
    const { result } = renderHook(() => useStreamText(80));

    act(() => result.current.append(''));

    expect(result.current.text).toBe('');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('卸载时清理未触发的定时器', () => {
    const { result, unmount } = renderHook(() => useStreamText(80));

    act(() => result.current.append('a'));
    act(() => result.current.append('b'));
    expect(vi.getTimerCount()).toBe(1);

    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });
});
