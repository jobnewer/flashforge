/**
 * lib/markdownFence.ts 单元用例（Q-06）。
 *
 * 流式 Markdown 的围栏切分决定"代码块会不会在闭合瞬间跳变"，
 * 边界条件多且都是纯函数，属于性价比最高的回归锁定点。
 */
import { describe, expect, it } from 'vitest';

import { splitUnclosedFence } from './markdownFence';

describe('splitUnclosedFence', () => {
  it('没有围栏时原样返回', () => {
    expect(splitUnclosedFence('普通段落\n第二行')).toEqual({
      stable: '普通段落\n第二行',
      tail: null,
    });
  });

  it('已闭合的围栏整体算 stable', () => {
    const text = '前文\n```js\nconst a = 1;\n```\n后文';
    expect(splitUnclosedFence(text)).toEqual({ stable: text, tail: null });
  });

  it('未闭合围栏切出 stable 与 tail', () => {
    expect(splitUnclosedFence('说明文字\n```html\n<div>正在生成')).toEqual({
      stable: '说明文字',
      tail: { lang: 'html', body: '<div>正在生成' },
    });
  });

  it('多个围栏时以最后一个未闭合的为准', () => {
    const result = splitUnclosedFence('a\n```js\nx\n```\nb\n```css\ny');
    expect(result.stable).toBe('a\n```js\nx\n```\nb');
    expect(result.tail).toEqual({ lang: 'css', body: 'y' });
  });

  it('支持 ~ 围栏', () => {
    expect(splitUnclosedFence('x\n~~~py\nprint(1)')).toEqual({
      stable: 'x',
      tail: { lang: 'py', body: 'print(1)' },
    });
  });

  it('行尾只收到 1-2 个反引号时先切出去（避免闪成正文）', () => {
    expect(splitUnclosedFence('正文\n``')).toEqual({
      stable: '正文',
      tail: { lang: '', body: '' },
    });
  });

  it('语言标记后面的附加信息不进入 lang', () => {
    expect(splitUnclosedFence('```ts title=demo')).toEqual({
      stable: '',
      tail: { lang: 'ts', body: '' },
    });
  });

  it('缩进 4 个空格的不算围栏', () => {
    const text = '段落\n    ```js\n    code';
    expect(splitUnclosedFence(text)).toEqual({ stable: text, tail: null });
  });

  it('空文本返回空 stable', () => {
    expect(splitUnclosedFence('')).toEqual({ stable: '', tail: null });
  });
});
