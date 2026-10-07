import { mergeCsp } from './csp.js';
import type { ResolvedConfig } from './options.js';
import { headersForPath } from './resolve.js';

const CSP = 'content-security-policy';
const CSP_RO = 'content-security-policy-report-only';
/** Headers that only make sense on documents. */
const DOCUMENT_ONLY = new Set([
  CSP,
  CSP_RO,
  'permissions-policy',
  'cross-origin-opener-policy',
  'x-frame-options',
  'x-permitted-cross-domain-policies',
]);

function isHtml(response: Response): boolean {
  return (response.headers.get('content-type') ?? '').toLowerCase().includes('text/html');
}

/**
 * Applies the configured headers to `response` and returns the response to send.
 *
 * - A header the route already set is never overridden (a page can opt out or tighten).
 * - The CSP is the exception: Astro's own policy (when `security.csp` is on) is completed with
 *   ours, keeping Astro's script/style hashes intact.
 * - Document-only headers are skipped for non-HTML responses (images, JSON, ...).
 * - Redirects and fetched responses have immutable headers: the response is rebuilt.
 */
export function applySecurityHeaders(
  response: Response,
  pathname: string,
  config: ResolvedConfig,
): Response {
  const wanted = headersForPath(config, pathname);
  const html = isHtml(response);
  // A redirect has no document to protect, but HSTS and nosniff still apply to it.
  const target = canMutate(response) ? response : rebuild(response);

  for (const [name, value] of Object.entries(wanted)) {
    const lower = name.toLowerCase();
    if (DOCUMENT_ONLY.has(lower) && !html) continue;
    if (lower === CSP && target.headers.has(CSP)) {
      target.headers.set(CSP, mergeCsp(target.headers.get(CSP), value));
      continue;
    }
    if (!target.headers.has(name)) target.headers.set(name, value);
  }
  return target;
}

function canMutate(response: Response): boolean {
  try {
    response.headers.set('x-astro-security-headers-probe', '1');
    response.headers.delete('x-astro-security-headers-probe');
    return true;
  } catch {
    return false;
  }
}

function rebuild(response: Response): Response {
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: new Headers(response.headers),
  });
}
