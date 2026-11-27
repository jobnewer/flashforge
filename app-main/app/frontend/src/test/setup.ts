/**
 * jsdom 环境兜底（unit / component 两个 project 共用）。
 *
 * 组件库依赖的浏览器 API 在 jsdom 中缺失或不完整，这里补最小实现，
 * 避免每个用例各自写一遍 mock。
 */
import '@testing-library/jest-dom/vitest';

// ---------------------------------------------------------------------------
// localStorage
// ---------------------------------------------------------------------------
// Node 25 默认暴露实验性的全局 localStorage（空壳对象，没有 getItem/setItem），
// 且不会被 jsdom 的实现覆盖，导致业务代码 window.localStorage.getItem 抛 TypeError。
// 浏览器运行时不走这段，仅测试环境替换为内存实现。

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      const value = store.get(key);
      return value === undefined ? null : value;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function ensureUsableLocalStorage(target: object & { localStorage?: Storage }) {
  let usable = false;
  try {
    usable = typeof target.localStorage?.getItem === 'function';
  } catch {
    usable = false;
  }
  if (!usable) {
    Object.defineProperty(target, 'localStorage', {
      configurable: true,
      value: createMemoryStorage(),
    });
  }
}

ensureUsableLocalStorage(window);
if ((globalThis as unknown) !== window) {
  ensureUsableLocalStorage(globalThis);
}

if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

if (!globalThis.IntersectionObserver) {
  globalThis.IntersectionObserver = class {
    readonly root = null;
    readonly rootMargin = '';
    readonly thresholds = [];
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  } as unknown as typeof IntersectionObserver;
}
