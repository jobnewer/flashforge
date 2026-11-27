/**
 * 流式 Markdown 的围栏切分（无 React 依赖，便于单测/脚本校验）。
 *
 * 流式时 ```html 尚未闭合，Markdown 会把围栏内容当普通段落渲染，
 * 闭合瞬间整块变成 pre，造成布局跳变。这里把「最后一个未闭合围栏」切出来，
 * 调用方对 stable 走 Markdown、对 tail 走等宽 pre 直出，闭合后自动并入。
 */

export interface FenceSplit {
  /** 已闭合部分（交给 Markdown 正常渲染） */
  stable: string;
  /** 未闭合围栏的内部内容；没有未闭合围栏时为 null */
  tail: { lang: string; body: string } | null;
}

export function splitUnclosedFence(text: string): FenceSplit {
  const lines = text.split('\n');
  let openAt = -1;
  let lang = '';
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^\s{0,3}(```+|~~~+)\s*([^\s`]*)/.exec(lines[i]);
    if (!match) continue;
    if (openAt === -1) {
      openAt = i;
      lang = match[2] ?? '';
    } else {
      openAt = -1;
      lang = '';
    }
  }
  // 行首只收到 1-2 个反引号时也是「正在写围栏」，先切出去，避免 `` 闪成正文
  if (openAt === -1 && /^\s{0,3}`{1,2}$/.test(lines[lines.length - 1] ?? '')) {
    return { stable: lines.slice(0, -1).join('\n'), tail: { lang: '', body: '' } };
  }
  if (openAt === -1) return { stable: text, tail: null };
  return {
    stable: lines.slice(0, openAt).join('\n'),
    tail: { lang, body: lines.slice(openAt + 1).join('\n') },
  };
}
