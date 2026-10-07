import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import node from '@astrojs/node';
import { build } from 'astro';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import securityHeaders from '../dist/index.js';

const root = new URL('./fixtures/ssr/', import.meta.url);
const dist = fileURLToPath(new URL('dist/', root));
// High, fixed port reserved for this test suite.
const PORT = 48731;
const base = `http://127.0.0.1:${PORT}`;

let server: ChildProcess | undefined;

async function waitUp(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`${base}/api/ping.json`);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error('fixture server did not start');
}

beforeAll(async () => {
  await rm(dist, { recursive: true, force: true });
  await build({
    root: fileURLToPath(root),
    configFile: false,
    logLevel: 'silent',
    output: 'server',
    adapter: node({ mode: 'standalone', staticHeaders: true }),
    integrations: [
      securityHeaders({
        csp: 'astro',
        routes: { '/embed/*': { 'X-Frame-Options': false, 'Content-Security-Policy': 'frame-ancestors *' } },
      }),
    ],
  });
  server = spawn('node', [`${dist}server/entry.mjs`], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(PORT) },
    stdio: 'ignore',
  });
  await waitUp();
});

afterAll(async () => {
  // Kill only the process we started, by PID.
  if (server?.pid) process.kill(server.pid);
  await rm(dist, { recursive: true, force: true });
});

async function headersOf(path: string, init?: RequestInit) {
  const res = await fetch(`${base}${path}`, { redirect: 'manual', ...init });
  await res.arrayBuffer();
  return { res, h: res.headers };
}

describe('SSR build with @astrojs/node', () => {
  it('SSR page: preset headers + Astro CSP completed with ours', async () => {
    const { h } = await headersOf('/');
    expect(h.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains');
    expect(h.get('x-content-type-options')).toBe('nosniff');
    expect(h.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    const csp = h.get('content-security-policy') ?? '';
    expect(csp).toMatch(/script-src [^;]*'sha256-/);
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it('prerendered page gets the same headers (it never reaches the middleware)', async () => {
    const { h } = await headersOf('/prerendered/');
    expect(h.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains');
    expect(h.get('x-frame-options')).toBe('SAMEORIGIN');
    const csp = h.get('content-security-policy') ?? '';
    expect(csp).toMatch(/script-src [^;]*'sha256-/);
    expect(csp).toContain("frame-ancestors 'self'");
  });

  it('prerendered root-path matching does not leak another page\'s entry', async () => {
    const { h } = await headersOf('/prerendered/');
    expect(h.get('permissions-policy')).toContain('camera=()');
  });

  it('JSON endpoint: transport headers yes, document headers no', async () => {
    const { h } = await headersOf('/api/ping.json');
    expect(h.get('strict-transport-security')).not.toBeNull();
    expect(h.get('x-content-type-options')).toBe('nosniff');
    expect(h.get('content-security-policy')).toBeNull();
  });

  it('redirects keep their location and gain the headers', async () => {
    const { res, h } = await headersOf('/old');
    expect(res.status).toBe(301);
    expect(h.get('location')).toBe('/');
    expect(h.get('strict-transport-security')).not.toBeNull();
  });

  it('route override: embeddable page', async () => {
    const { h } = await headersOf('/embed/widget/');
    expect(h.get('x-frame-options')).toBeNull();
    expect(h.get('content-security-policy')).toContain('frame-ancestors *');
    expect(h.get('content-security-policy')).not.toContain("frame-ancestors 'self'");
  });

  it('wrote _headers.json for the adapter, root entry first, and no public _headers file', async () => {
    const entries = JSON.parse(await readFile(`${dist}_headers.json`, 'utf8')) as Array<{ pathname: string }>;
    expect(entries[0]?.pathname).toBe('/prerendered/');
    await expect(readFile(`${dist}client/_headers`, 'utf8')).rejects.toThrow();
  });
});

describe('check CLI against the fixture server', () => {
  const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

  it('grades an SSR page: every check but HSTS (plain HTTP) passes', async () => {
    const { stdout } = await promisify(execFile)('node', [cli, 'check', `${base}/`, '--json']);
    const report = JSON.parse(stdout);
    const failing = report.checks.filter((c: { status: string }) => c.status === 'fail').map((c: { id: string }) => c.id);
    expect(failing).toEqual(['hsts']);
    expect(report.checks.find((c: { id: string }) => c.id === 'csp').status).toBe('pass');
    expect(report.score).toBeGreaterThanOrEqual(80);
  });

  it('exits 1 below --min and 2 on bad input', async () => {
    await expect(promisify(execFile)('node', [cli, 'check', `${base}/`, '--min', 'A+'])).rejects.toMatchObject({ code: 1 });
    await expect(promisify(execFile)('node', [cli, 'check', `${base}/`, '--min', 'Z'])).rejects.toMatchObject({ code: 2 });
  });
});
