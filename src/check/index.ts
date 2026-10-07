import { gradeHeaders, type Report } from './grade.js';

export { gradeHeaders, isGrade, meetsGrade } from './grade.js';
export type { CheckResult, CheckStatus, Grade, GradeInput, Report } from './grade.js';
export { formatReport } from './format.js';

export interface CheckOptions {
  /** Milliseconds per request. Default 10000. */
  timeout?: number;
  /** Redirects to follow before grading. Default 5. */
  maxRedirects?: number;
  /** Injectable for tests. */
  fetch?: typeof fetch;
}

/** Fetches `url`, follows redirects and grades the security headers of the final response. */
export async function checkUrl(input: string, options: CheckOptions = {}): Promise<Report> {
  const doFetch = options.fetch ?? fetch;
  const maxRedirects = options.maxRedirects ?? 5;
  let url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  const start = url.href;

  for (let hop = 0; ; hop++) {
    const res = await doFetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeout ?? 10_000),
      headers: { 'user-agent': 'astro-security-headers-check', accept: 'text/html,*/*;q=0.5' },
    });
    await res.body?.cancel();
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      if (hop >= maxRedirects) throw new Error(`Too many redirects (more than ${maxRedirects}) from ${start}`);
      url = new URL(location, url);
      continue;
    }
    const headers: Record<string, string> = {};
    res.headers.forEach((value, name) => {
      headers[name.toLowerCase()] = value;
    });
    const graded = gradeHeaders({ headers, https: url.protocol === 'https:' });
    return { url: start, finalUrl: url.href, status: res.status, ...graded };
  }
}
