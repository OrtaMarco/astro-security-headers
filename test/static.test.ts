import { readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'astro';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// The tests exercise the compiled package, exactly as a user would consume it.
import securityHeaders from '../dist/index.js';

const root = new URL('./fixtures/static/', import.meta.url);
const dist = fileURLToPath(new URL('dist/', root));

async function buildFixture(options: Parameters<typeof securityHeaders>[0]) {
  await rm(dist, { recursive: true, force: true });
  await build({
    root: fileURLToPath(root),
    configFile: false,
    logLevel: 'silent',
    integrations: [securityHeaders(options)],
  });
  return readFile(`${dist}_headers`, 'utf8');
}

describe('static build: _headers', () => {
  let headers: string;

  beforeAll(async () => {
    headers = await buildFixture({
      csp: 'astro',
      routes: { '/embed/*': { 'X-Frame-Options': false, 'Content-Security-Policy': 'frame-ancestors *' } },
    });
  });
  afterAll(() => rm(dist, { recursive: true, force: true }));

  it('has a global block with the preset headers and no CSP', () => {
    const global = headers.split('\n\n').find((b) => b.startsWith('/*\n'));
    expect(global).toBeDefined();
    expect(global).toContain('Strict-Transport-Security: max-age=31536000; includeSubDomains');
    expect(global).toContain('X-Content-Type-Options: nosniff');
    expect(global).not.toContain('Content-Security-Policy');
  });

  it("emits a per-page CSP carrying Astro's hashes plus the directives a <meta> cannot hold", () => {
    const about = headers.split('\n\n').find((b) => b.startsWith('/about/\n'));
    expect(about).toMatch(/script-src [^;]*'sha256-/);
    expect(about).toContain("frame-ancestors 'self'");
    expect(about).toContain("object-src 'none'");
  });

  it('applies the route override and uses the override CSP for that page', () => {
    const block = headers.split('\n\n').find((b) => b.startsWith('/embed/*\n'));
    expect(block).toContain('! X-Frame-Options');
    const page = headers.split('\n\n').find((b) => b.startsWith('/embed/widget/\n'));
    expect(page).toContain('frame-ancestors *');
    expect(page).not.toContain("frame-ancestors 'self'");
  });

  it('keeps Astro\'s own <meta> CSP in the HTML', async () => {
    const html = await readFile(`${dist}about/index.html`, 'utf8');
    expect(html).toContain('http-equiv="content-security-policy"');
  });
});

describe('static build: uniform policy', () => {
  afterAll(() => rm(dist, { recursive: true, force: true }));

  it('puts the one shared CSP in the global block', async () => {
    const headers = await buildFixture({ csp: 'astro' });
    const blocks = headers.split('\n\n').filter((b) => b.includes('Content-Security-Policy'));
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatch(/^\/\*\n/);
    expect(blocks[0]).toMatch(/script-src [^;]*'sha256-/);
  });
});

describe('static build: vercel.json', () => {
  afterAll(async () => {
    await rm(fileURLToPath(new URL('vercel.json', root)), { force: true });
    await rm(dist, { recursive: true, force: true });
  });

  it('writes a headers array without clobbering other keys', async () => {
    await buildFixture({ static: { vercel: true } });
    const json = JSON.parse(await readFile(fileURLToPath(new URL('vercel.json', root)), 'utf8'));
    expect(json.headers[0].source).toBe('/(.*)');
    expect(json.headers[0].headers).toContainEqual({ key: 'X-Content-Type-Options', value: 'nosniff' });
  });
});
