/**
 * Safely parses a Fetch JSON response without throwing raw SyntaxErrors
 * when an upstream proxy returns HTML or an empty body.
 */
export async function parseJsonSafe<T = Record<string, unknown>>(
  res: Response,
  fallbackMessage = 'Unexpected server response.',
): Promise<T> {
  const text = await res.text();
  if (!text) {
    if (!res.ok) {
      if (res.status === 404) {
        throw new Error(
          `${fallbackMessage} (HTTP 404 — /api/* backend function is not reachable on this URL. Ensure Netlify Functions are deployed or run npm run dev.)`,
        );
      }
      throw new Error(`${fallbackMessage} (HTTP ${res.status})`);
    }
    return {} as T;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    const trimmed = text.trim();
    const looksLikeHtml =
      contentType.includes('text/html') ||
      /^<!doctype\s+html/i.test(trimmed) ||
      /^<html[\s>]/i.test(trimmed);
    if (!res.ok) {
      if (looksLikeHtml && res.status === 404) {
        throw new Error(
          `${fallbackMessage} (API endpoint not found — verify netlify.toml routes /api/* to /.netlify/functions/api/:splat.)`,
        );
      }
      throw new Error(`${fallbackMessage} (HTTP ${res.status})`);
    }
    if (looksLikeHtml) {
      throw new Error(
        `${fallbackMessage} (Received HTML instead of JSON — verify /api/* is routed to the Netlify Function before the /* SPA fallback.)`,
      );
    }
    throw new Error(`${fallbackMessage} (Invalid JSON response)`);
  }
}

/**
 * Copies text to the clipboard safely, returning true only if a copy actually succeeded.
 * Includes a textarea execCommand fallback for restricted iframe contexts.
 */
export async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea fallback
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', 'true');
    el.style.position = 'fixed';
    el.style.top = '-9999px';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    el.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}
