import { isValidElement, useState, type ReactNode, type TableHTMLAttributes } from 'react';
import Markdown from 'markdown-to-jsx';
import { Check, ChevronDown, Copy } from 'lucide-react';
import { copyText } from '@/lib/clipboard';
import { splitUnclosedFence } from '@/lib/markdownFence';
import { cn } from '@/lib/utils';

type AgentMarkdownProps = {
  text: string;
  className?: string;
};

/** 折叠阈值：超过该行数的代码块默认收起，避免长代码把聊天列撑开 */
const COLLAPSE_LINES = 18;

/** 从 React 子节点还原纯文本（pre > code 的原文，复制用） */
function nodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children);
  return '';
}

/** 已闭合代码块：语言标签 + 复制 + 超长折叠（语法高亮属 P1，这里只保证结构稳定） */
function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const el = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children : null;
  const lang = /language-([\w+#.-]+)/.exec(el?.props.className ?? '')?.[1] ?? '';
  const code = nodeText(el ? el.props.children : children).replace(/\n$/, '');
  const lineCount = code ? code.split('\n').length : 0;
  const collapsible = lineCount > COLLAPSE_LINES;
  const collapsed = collapsible && !expanded;

  async function copyCode() {
    // 非安全上下文（http + IP 访问）下 navigator.clipboard 不可用，copyText 内部已降级
    if (!(await copyText(code))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <div className="agent-code">
      <div className="agent-code-head">
        <span className="agent-code-lang">{lang || 'code'}</span>
        <button type="button" onClick={() => void copyCode()} className="agent-code-copy" aria-label="复制代码">
          {copied ? <Check className="h-3 w-3" strokeWidth={2.4} /> : <Copy className="h-3 w-3" strokeWidth={2} />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre className={cn('agent-code-body', collapsed && 'is-collapsed')}>
        <code>{code}</code>
      </pre>
      {collapsible && (
        <button type="button" onClick={() => setExpanded((value) => !value)} className="agent-code-more">
          <ChevronDown className={cn('h-3 w-3 transition-transform', expanded && 'rotate-180')} strokeWidth={2} />
          {expanded ? '收起' : `展开全部 ${lineCount} 行`}
        </button>
      )}
    </div>
  );
}

/** 未闭合围栏的尾部：与最终代码块同构，闭合前后不跳版 */
function StreamingCode({ lang, body }: { lang: string; body: string }) {
  return (
    <div className="agent-code agent-code-streaming">
      <div className="agent-code-head">
        <span className="agent-code-lang">{lang || 'code'}</span>
        <span className="agent-code-status">生成中…</span>
      </div>
      <pre className="agent-code-body">
        <code>{body}</code>
      </pre>
    </div>
  );
}

/** 表格外包横向滚动：窄聊天列（340px）下表格内部滚动，不撑破页面 */
function TableWrap(props: TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div className="agent-table-wrap">
      <table {...props} />
    </div>
  );
}

/**
 * 助手输出的 Markdown 渲染：聊天区小字号排版。
 * 不用 prose：对话气泡宽度窄，全局 typography 的比例在这里偏大，样式统一收敛在 index.css 的 .agent-markdown。
 * 流式安全：未闭合围栏走 pre 直出，避免「正文 → 代码块」瞬间重排。
 */
export default function AgentMarkdown({ text, className }: AgentMarkdownProps) {
  const { stable, tail } = splitUnclosedFence(text);
  return (
    <div className={cn('agent-markdown', className)}>
      {stable.trim() ? (
        <Markdown
          options={{
            forceBlock: true,
            overrides: {
              a: { props: { target: '_blank', rel: 'noreferrer noopener' } },
              pre: { component: CodeBlock },
              table: { component: TableWrap },
            },
          }}
        >
          {stable}
        </Markdown>
      ) : null}
      {tail ? <StreamingCode lang={tail.lang} body={tail.body} /> : null}
    </div>
  );
}
