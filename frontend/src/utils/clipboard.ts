/**
 * Copy text to the clipboard with a synchronous fallback for webviews where the
 * async Clipboard API is unavailable or permission-gated.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.top = '-9999px';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(textarea);
      return copied;
    } catch {
      return false;
    }
  }
}

/** Announce a completed copy through the app's existing toast channel. */
export function announceCopied(message = 'Tersalin ke clipboard'): void {
  window.dispatchEvent(new CustomEvent('tline-toast', { detail: { message } }));
}
