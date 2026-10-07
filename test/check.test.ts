import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkUrl, formatReport, gradeHeaders, meetsGrade } from '../src/check/index.js';

const GOOD = {
  'content-security-policy':
    "script-src 'self' 'sha256-abc'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};

describe('gradeHeaders', () => {
  it('gives A+ to a complete, clean policy', () => {
    const r = gradeHeaders({ headers: GOOD, https: true });
    expect(r.score).toBe(100);
    expect(r.grade).toBe('A+');
  });

  it('gives F to a site with nothing', () => {
    const r = gradeHeaders({ headers: {}, https: true });
    expect(r.grade).toBe('F');
    expect(r.checks.filter((c) => c.status === 'fail').length).toBeGreaterThanOrEqual(7);
  });

  it("penalises 'unsafe-inline' scripts and caps the grade without a CSP", () => {
    const weak = gradeHeaders({
      headers: { ...GOOD, 'content-security-policy': "script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'" },
      https: true,
    });
    expect(weak.checks[0]?.message).toContain("'unsafe-inline'");
    expect(weak.grade).not.toBe('A+');

    const noCsp = { ...GOOD } as Record<string, string>;
    delete noCsp['content-security-policy'];
    expect(['B', 'C']).toContain(gradeHeaders({ headers: noCsp, https: true }).grade);
  });

  it('treats a Report-Only CSP as not protecting', () => {
    const h = { ...GOOD } as Record<string, string>;
    delete h['content-security-policy'];
    h['content-security-policy-report-only'] = "script-src 'self'";
    expect(gradeHeaders({ headers: h, https: true }).checks[0]?.status).toBe('warn');
  });

  it('fails HSTS over plain HTTP and for short max-age', () => {
    expect(gradeHeaders({ headers: GOOD, https: false }).checks[1]?.status).toBe('fail');
    const short = gradeHeaders({ headers: { ...GOOD, 'strict-transport-security': 'max-age=300' }, https: true });
    expect(short.checks[1]?.status).toBe('warn');
  });

  it('flags version disclosure without changing the order of checks', () => {
    const r = gradeHeaders({ headers: { ...GOOD, 'x-powered-by': 'Express' }, https: true });
    expect(r.checks.at(-1)?.status).toBe('warn');
  });

  it('compares grades', () => {
    expect(meetsGrade('A', 'B')).toBe(true);
    expect(meetsGrade('C', 'B')).toBe(false);
    expect(meetsGrade('A+', 'A+')).toBe(true);
  });
});

describe('checkUrl against a live server', () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/redirect') {
        res.writeHead(302, { location: '/bare' }).end();
      } else if (req.url === '/loop') {
        res.writeHead(302, { location: '/loop' }).end();
      } else if (req.url === '/bare') {
        res.writeHead(200, { 'content-type': 'text/html', 'x-powered-by': 'Express' }).end('<p>hi</p>');
      } else {
        res.writeHead(200, { 'content-type': 'text/html' }).end('<p>hi</p>');
      }
    });
    // Port 0: the OS picks a free one; we only ever close our own server.
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('follows redirects and grades the final response', async () => {
    const report = await checkUrl(`${base}/redirect`);
    expect(report.finalUrl).toBe(`${base}/bare`);
    expect(report.grade).toBe('F');
    expect(report.notes).toContain('Checked over plain HTTP.');
    expect(formatReport(report)).toContain('Grade F');
  });

  it('gives up on redirect loops', async () => {
    await expect(checkUrl(`${base}/loop`, { maxRedirects: 2 })).rejects.toThrow(/Too many redirects/);
  });
});
