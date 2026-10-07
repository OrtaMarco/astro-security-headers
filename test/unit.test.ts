import { describe, expect, it } from 'vitest';
import { applySecurityHeaders } from '../src/apply.js';
import { buildCsp, mergeCsp, parseCsp } from '../src/csp.js';
import { headersForPath, matchesRoute, OptionsError, resolveConfig } from '../src/resolve.js';
import {
  buildRules,
  extractMetaCsp,
  htmlFileToPathname,
  renderHeadersFile,
  renderNodeHeaders,
  renderVercelHeaders,
} from '../src/static.js';

describe('csp', () => {
  it('keeps the first occurrence of a repeated directive', () => {
    expect(parseCsp("a 1; a 2; b").get('a')).toEqual(['1']);
  });

  it("completes Astro's policy without touching its hashes", () => {
    const astro = "script-src 'self' 'sha256-abc'; style-src 'self'";
    const ours = "frame-ancestors 'self'; script-src 'unsafe-inline'; object-src 'none'";
    expect(mergeCsp(astro, ours)).toBe(
      "script-src 'self' 'sha256-abc'; style-src 'self'; frame-ancestors 'self'; object-src 'none'",
    );
  });

  it('builds a policy string', () => {
    expect(buildCsp({ 'img-src': ["'self'", 'data:'], 'upgrade-insecure-requests': true, 'x': false })).toBe(
      "img-src 'self' data:; upgrade-insecure-requests",
    );
  });
});

describe('resolveConfig', () => {
  it('balanced is the default and carries every expected header', () => {
    const { headers } = resolveConfig();
    expect(Object.keys(headers).sort()).toEqual(
      [
        'Content-Security-Policy',
        'Cross-Origin-Opener-Policy',
        'Cross-Origin-Resource-Policy',
        'Permissions-Policy',
        'Referrer-Policy',
        'Strict-Transport-Security',
        'X-Content-Type-Options',
        'X-Frame-Options',
        'X-Permitted-Cross-Domain-Policies',
      ].sort(),
    );
    expect(headers['Strict-Transport-Security']).toBe('max-age=31536000; includeSubDomains');
    expect(headers['Content-Security-Policy']).toContain("frame-ancestors 'self'");
  });

  it('strict denies framing and requests preload', () => {
    const { headers } = resolveConfig({ preset: 'strict' });
    expect(headers['X-Frame-Options']).toBe('DENY');
    expect(headers['Strict-Transport-Security']).toContain('preload');
    expect(headers['Content-Security-Policy']).toContain("frame-ancestors 'none'");
  });

  it('off emits nothing unless asked', () => {
    expect(resolveConfig({ preset: 'off' }).headers).toEqual({});
    expect(resolveConfig({ preset: 'off', hsts: { maxAge: 60 } }).headers).toEqual({
      'Strict-Transport-Security': 'max-age=60',
    });
  });

  it('applies overrides case-insensitively and removes with false', () => {
    const { headers } = resolveConfig({
      headers: { 'x-frame-options': 'DENY', 'Cross-Origin-Resource-Policy': false },
      hsts: false,
    });
    expect(headers['X-Frame-Options']).toBe('DENY');
    expect(headers['Cross-Origin-Resource-Policy']).toBeUndefined();
    expect(headers['Strict-Transport-Security']).toBeUndefined();
  });

  it('csp: false drops the CSP; reportOnly renames it', () => {
    expect(resolveConfig({ csp: false }).cspHeader).toBeNull();
    const ro = resolveConfig({ csp: { reportOnly: true, reportUri: '/r' } });
    expect(ro.cspHeader).toBe('Content-Security-Policy-Report-Only');
    expect(ro.headers['Content-Security-Policy-Report-Only']).toContain('report-uri /r');
  });

  it('rejects unknown presets and route patterns without a leading slash', () => {
    expect(() => resolveConfig({ preset: 'nope' as never })).toThrow(OptionsError);
    expect(() => resolveConfig({ routes: { embed: {} } })).toThrow(OptionsError);
  });

  it('route overrides apply by prefix', () => {
    const config = resolveConfig({ routes: { '/embed/*': { 'X-Frame-Options': false, 'Content-Security-Policy': 'frame-ancestors *' } } });
    expect(matchesRoute('/embed/*', '/embed/calc/')).toBe(true);
    expect(matchesRoute('/embed/*', '/other/')).toBe(false);
    const embed = headersForPath(config, '/embed/calc/');
    expect(embed['X-Frame-Options']).toBeUndefined();
    expect(embed['Content-Security-Policy']).toBe('frame-ancestors *');
    expect(headersForPath(config, '/')['X-Frame-Options']).toBe('SAMEORIGIN');
  });
});

describe('applySecurityHeaders', () => {
  const config = resolveConfig({ csp: 'astro' });
  const html = () => new Response('<p>x</p>', { headers: { 'content-type': 'text/html' } });

  it('adds the headers to an HTML response', () => {
    const res = applySecurityHeaders(html(), '/', config);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('permissions-policy')).toContain('camera=()');
  });

  it("merges with Astro's CSP header instead of replacing it", () => {
    const base = html();
    base.headers.set('content-security-policy', "script-src 'self' 'sha256-abc'");
    const csp = applySecurityHeaders(base, '/', config).headers.get('content-security-policy');
    expect(csp).toContain("script-src 'self' 'sha256-abc'");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it('does not override what the route set', () => {
    const base = html();
    base.headers.set('x-frame-options', 'DENY');
    expect(applySecurityHeaders(base, '/', config).headers.get('x-frame-options')).toBe('DENY');
  });

  it('keeps document-only headers off non-HTML responses', () => {
    const json = new Response('{}', { headers: { 'content-type': 'application/json' } });
    const res = applySecurityHeaders(json, '/api', config);
    expect(res.headers.get('content-security-policy')).toBeNull();
    expect(res.headers.get('strict-transport-security')).not.toBeNull();
  });

  it('rebuilds immutable responses (redirects)', () => {
    const redirect = Response.redirect('https://example.com/', 301);
    const res = applySecurityHeaders(redirect, '/old', config);
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://example.com/');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
});

describe('static output', () => {
  it('extracts the meta CSP and decodes entities', () => {
    const html = `<head><meta http-equiv="content-security-policy" content="script-src &#39;self&#39; &#39;sha256-a=&#39;"></head>`;
    expect(extractMetaCsp(html)).toBe("script-src 'self' 'sha256-a='");
    expect(extractMetaCsp('<head></head>')).toBeNull();
  });

  it('maps files to URL paths', () => {
    expect(htmlFileToPathname('index.html')).toBe('/');
    expect(htmlFileToPathname('blog/post/index.html')).toBe('/blog/post/');
    expect(htmlFileToPathname('about.html')).toBe('/about.html');
  });

  const config = resolveConfig({ csp: 'astro', routes: { '/embed/*': { 'X-Frame-Options': false } } });
  const pages = [
    { pathname: '/', csp: "script-src 'sha256-r'" },
    { pathname: '/about/', csp: "script-src 'sha256-a'" },
  ];

  it('never emits the CSP in two blocks that match the same page', () => {
    const rules = buildRules(config, pages, { trailingSlash: 'always' });
    expect(rules[0]?.headers['Content-Security-Policy']).toBeUndefined();
    const withCsp = rules.filter((r) => 'Content-Security-Policy' in r.headers);
    expect(withCsp.map((r) => r.source)).toEqual(['/', '/about/']);
    expect(withCsp[1]?.headers['Content-Security-Policy']).toContain("script-src 'sha256-a'");
    expect(withCsp[1]?.headers['Content-Security-Policy']).toContain("frame-ancestors 'self'");
  });

  it('moves a CSP shared by every page into the global block', () => {
    const same = [
      { pathname: '/', csp: "script-src 'sha256-x'" },
      { pathname: '/about/', csp: "script-src 'sha256-x'" },
    ];
    const rules = buildRules(resolveConfig({ csp: 'astro' }), same, { trailingSlash: 'always' });
    expect(rules).toHaveLength(1);
    expect(rules[0]?.headers['Content-Security-Policy']).toContain("script-src 'sha256-x'");
    expect(rules[0]?.headers['Content-Security-Policy']).toContain("frame-ancestors 'self'");
  });

  it('renders a _headers file with detach lines', () => {
    const text = renderHeadersFile(buildRules(config, pages, { trailingSlash: 'always' }));
    expect(text).toContain('/*\n  X-Content-Type-Options: nosniff');
    expect(text).toContain('/embed/*\n  ! X-Frame-Options');
  });

  it('renders vercel entries that exclude overridden paths from the global one', () => {
    const entries = renderVercelHeaders(buildRules(config, pages, { trailingSlash: 'always' }));
    expect(entries[0]?.source).toBe('/((?!(?:embed/)).*)');
    const embed = entries.find((e) => e.source === '/embed/:path*');
    expect(embed?.headers.some((h) => h.key === 'X-Frame-Options')).toBe(false);
    expect(embed?.headers.some((h) => h.key === 'X-Content-Type-Options')).toBe(true);
  });

  it('puts the root first in the node headers file', () => {
    const entries = renderNodeHeaders(config, [pages[1]!, pages[0]!]);
    expect(entries[0]?.pathname).toBe('/');
  });
});
