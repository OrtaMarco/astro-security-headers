import { parseCsp } from '../csp.js';

export type CheckStatus = 'pass' | 'warn' | 'fail';
export type Grade = 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';

export interface CheckResult {
  id: string;
  header: string;
  status: CheckStatus;
  points: number;
  max: number;
  message: string;
}

export interface Report {
  url: string;
  finalUrl: string;
  status: number;
  score: number;
  grade: Grade;
  checks: CheckResult[];
  /** Observations that do not change the score. */
  notes: string[];
}

export interface GradeInput {
  /** Lowercased header name → value of the final response. */
  headers: Record<string, string>;
  /** Whether the final URL is HTTPS (HSTS means nothing over HTTP). */
  https: boolean;
}

/** Safe `Referrer-Policy` values: they never send the full URL cross-origin. */
const GOOD_REFERRER = new Set([
  'no-referrer',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin',
  'origin-when-cross-origin',
  'origin',
]);
/** Powerful features a content site normally has no use for. */
const SENSITIVE_FEATURES = ['camera', 'microphone', 'geolocation'];

function make(id: string, header: string, max: number): (status: CheckStatus, points: number, message: string) => CheckResult {
  return (status, points, message) => ({ id, header, status, points, max, message });
}

function checkCsp(h: Record<string, string>): { result: CheckResult; clean: boolean } {
  const mk = make('csp', 'Content-Security-Policy', 25);
  const value = h['content-security-policy'];
  if (!value) {
    if (h['content-security-policy-report-only']) {
      return { result: mk('warn', 5, 'Only Content-Security-Policy-Report-Only is set: it reports but does not protect.'), clean: false };
    }
    return { result: mk('fail', 0, 'No Content-Security-Policy header.'), clean: false };
  }
  const csp = parseCsp(value);
  const script = csp.get('script-src') ?? csp.get('default-src');
  let points = 0;
  const problems: string[] = [];

  if (script) {
    points += 12;
    if (script.includes("'unsafe-inline'") && !script.some((v) => v.startsWith("'nonce-") || v.startsWith("'sha"))) {
      points -= 8;
      problems.push("script-src allows 'unsafe-inline'");
    }
    if (script.includes("'unsafe-eval'")) {
      points -= 3;
      problems.push("script-src allows 'unsafe-eval'");
    }
    if (script.includes('*') || script.includes('http:') || script.includes('https:')) {
      points -= 4;
      problems.push('script-src allows any host');
    }
  } else {
    problems.push('no script-src or default-src');
  }
  if (csp.has('object-src') || csp.get('default-src')?.includes("'none'")) points += 4;
  else problems.push('no object-src');
  if (csp.has('base-uri')) points += 4;
  else problems.push('no base-uri');
  if (csp.has('frame-ancestors')) points += 5;
  else problems.push('no frame-ancestors');

  points = Math.max(0, Math.min(25, points));
  const clean = problems.length === 0;
  return {
    result: mk(clean ? 'pass' : points >= 15 ? 'warn' : 'fail', points, clean ? 'Strong policy.' : `Weaknesses: ${problems.join('; ')}.`),
    clean,
  };
}

function checkHsts(h: Record<string, string>, https: boolean): CheckResult {
  const mk = make('hsts', 'Strict-Transport-Security', 20);
  const value = h['strict-transport-security'];
  if (!https) return mk('fail', 0, 'The site is not served over HTTPS; HSTS cannot apply.');
  if (!value) return mk('fail', 0, 'No Strict-Transport-Security header.');
  const maxAge = Number(/max-age=(\d+)/i.exec(value)?.[1] ?? NaN);
  if (!Number.isFinite(maxAge) || maxAge <= 0) return mk('fail', 0, 'HSTS max-age is missing or zero.');
  if (maxAge < 15552000) return mk('warn', 10, `max-age=${maxAge} is under 6 months.`);
  const sub = /includesubdomains/i.test(value);
  return sub
    ? mk('pass', 20, 'HSTS with includeSubDomains.')
    : mk('pass', 17, 'HSTS present; consider includeSubDomains once every subdomain is HTTPS.');
}

export function gradeHeaders(input: GradeInput): { score: number; grade: Grade; checks: CheckResult[]; notes: string[] } {
  const h = input.headers;
  const checks: CheckResult[] = [];
  const notes: string[] = [];

  const csp = checkCsp(h);
  checks.push(csp.result, checkHsts(h, input.https));

  const nosniff = make('nosniff', 'X-Content-Type-Options', 10);
  checks.push(
    h['x-content-type-options']?.trim().toLowerCase() === 'nosniff'
      ? nosniff('pass', 10, 'nosniff.')
      : nosniff('fail', 0, 'Missing "X-Content-Type-Options: nosniff".'),
  );

  const referrer = make('referrer', 'Referrer-Policy', 10);
  const rp = h['referrer-policy']?.split(',').pop()?.trim().toLowerCase();
  checks.push(
    !rp
      ? referrer('fail', 0, 'No Referrer-Policy (browsers default to strict-origin-when-cross-origin, but say it).')
      : GOOD_REFERRER.has(rp)
        ? referrer('pass', 10, rp)
        : referrer('warn', 4, `"${rp}" can leak full URLs.`),
  );

  const frame = make('frame', 'X-Frame-Options / frame-ancestors', 10);
  const xfo = h['x-frame-options']?.trim().toUpperCase();
  const hasFa = parseCsp(h['content-security-policy'] ?? '').has('frame-ancestors');
  checks.push(
    hasFa || xfo === 'DENY' || xfo === 'SAMEORIGIN'
      ? frame('pass', 10, hasFa ? 'frame-ancestors.' : xfo ?? '')
      : frame('fail', 0, 'Nothing prevents clickjacking (no frame-ancestors or X-Frame-Options).'),
  );

  const perms = make('permissions', 'Permissions-Policy', 10);
  const pp = h['permissions-policy'];
  if (!pp) checks.push(perms('fail', 0, 'No Permissions-Policy.'));
  else {
    const denied = SENSITIVE_FEATURES.filter((f) => new RegExp(`${f}=\\(\\s*\\)`).test(pp));
    checks.push(
      denied.length === SENSITIVE_FEATURES.length
        ? perms('pass', 10, 'Camera, microphone and geolocation denied.')
        : perms('warn', 6, `Present, but ${SENSITIVE_FEATURES.filter((f) => !denied.includes(f)).join(', ')} not denied.`),
    );
  }

  const coop = make('coop', 'Cross-Origin-Opener-Policy', 5);
  checks.push(
    h['cross-origin-opener-policy']
      ? coop('pass', 5, h['cross-origin-opener-policy'] ?? '')
      : coop('fail', 0, 'No Cross-Origin-Opener-Policy.'),
  );
  const corp = make('corp', 'Cross-Origin-Resource-Policy', 5);
  checks.push(
    h['cross-origin-resource-policy']
      ? corp('pass', 5, h['cross-origin-resource-policy'] ?? '')
      : corp('fail', 0, 'No Cross-Origin-Resource-Policy.'),
  );

  // Information disclosure: scored as a deduction-free bonus so a clean site can reach 100.
  const leak = make('leak', 'Server / X-Powered-By', 5);
  const disclosed = [h['x-powered-by'], /\d/.test(h.server ?? '') ? h.server : undefined].filter(Boolean);
  checks.push(
    disclosed.length === 0
      ? leak('pass', 5, 'No version information disclosed.')
      : leak('warn', 0, `Discloses: ${disclosed.join(', ')}.`),
  );

  if (h['content-security-policy-report-only'] && h['content-security-policy']) {
    notes.push('A Report-Only CSP is also present.');
  }
  if (!input.https) notes.push('Checked over plain HTTP.');

  const score = checks.reduce((sum, c) => sum + c.points, 0);
  const max = checks.reduce((sum, c) => sum + c.max, 0);
  const pct = Math.round((score / max) * 100);
  let grade: Grade = pct >= 85 ? 'A' : pct >= 70 ? 'B' : pct >= 55 ? 'C' : pct >= 40 ? 'D' : 'F';
  // A+ is reserved for a clean CSP plus everything else perfect.
  if (pct === 100 && csp.clean) grade = 'A+';
  // A missing CSP or HSTS caps the grade: the rest cannot compensate.
  if (checks[0]?.status === 'fail' && (grade === 'A' || grade === 'A+')) grade = 'B';
  return { score: pct, grade, checks, notes };
}

const ORDER: Grade[] = ['A+', 'A', 'B', 'C', 'D', 'F'];

/** True when `grade` is at least as good as `min`. */
export function meetsGrade(grade: Grade, min: Grade): boolean {
  return ORDER.indexOf(grade) <= ORDER.indexOf(min);
}

export function isGrade(value: string): value is Grade {
  return (ORDER as string[]).includes(value);
}
