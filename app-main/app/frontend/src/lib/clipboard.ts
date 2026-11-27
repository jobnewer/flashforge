/**
 * 复制文本到剪贴板。
 *
 * `navigator.clipboard` 只在安全上下文（HTTPS 或 localhost）下可用；
 * 以 `http://<服务器 IP>:3000` 访问部署在服务器上的前端时它不是安全上下文，
 * `navigator.clipboard` 为 undefined，写入会直接抛错。
 * 因此这里统一降级到 `document.execCommand('copy')`（不受安全上下文限制）。
 *
 * 返回是否复制成功，调用方据此决定 toast 文案。
 */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 权限被拒或文档失焦时继续尝试降级方案
    }
  }

  if (typeof document === 'undefined') return false;

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.width = '1px';
  textarea.style.height = '1px';
  textarea.style.padding = '0';
  textarea.style.border = 'none';
  textarea.style.outline = 'none';
  textarea.style.opacity = '0';

  const previousFocus = document.activeElement as HTMLElement | null;
  document.body.appendChild(textarea);

  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
    previousFocus?.focus?.();
  }
}
