# Design

## Problem

An Astro site can ship with **no security headers at all** and nothing will tell you. In real
audits of three Astro sites (all SSR with `@astrojs/node`), one emitted none in production: its
middleware only implemented an unrelated feature and returned before touching any header.
Even sites that do emit them usually cover only the SSR path:

- Prerendered pages are served by the adapter/host *before* middleware runs, so middleware-set
  headers never reach them.
- Astro's own `security.csp` (stable since v6) emits `<meta http-equiv>` for prerendered pages
  and a `Content-Security-Policy` **header** for SSR pages. A middleware that only sets its own
  CSP "if the route has none" silently drops `frame-ancestors`, `object-src`, `base-uri`,
  `upgrade-insecure-requests` as soon as Astro's CSP is on, and a `<meta>` CSP cannot carry
  `frame-ancestors` at all.

## User

Someone shipping an Astro site who wants a good grade on securityheaders-style scanners without
hand-writing a middleware, a `_headers` file and a `vercel.json` that drift apart.

## What Astro already does (and we do not duplicate)

Verified against astro 7.3.6 / @astrojs/node 11.1.7 sources:

- `security.csp` computes script/style hashes. It never writes `HSTS`, `Referrer-Policy`,
  `Permissions-Policy`, `X-Content-Type-Options`, COOP, CORP.
- Destination of the CSP: `meta` for prerendered routes, `header` for SSR routes; `adapter`
  when the adapter declares `adapterFeatures.staticHeaders`, in which case the adapter
  receives `routeToHeaders` and writes the CSP per page (the node adapter writes only the CSP
  into `_headers.json`).
- Astro does not generate `_headers` / `vercel.json` for plain static builds.

So the CSP *hashes* are Astro's job. This package **reads** them (from the response header in
SSR, from the built HTML's `<meta>` for static) and **completes** the policy with the
directives Astro does not manage.

## Scope v0.1

1. `securityHeaders(options)` integration.
2. Presets `balanced` (default) and `strict`, `off`; per-header overrides; per-route overrides.
3. SSR: a middleware (`addMiddleware`, order `pre`) that sets headers on every response without
   overriding what a route already set, and **merges** Astro's CSP header with ours.
4. Static: after the build, emit
   - `_headers` (Netlify, Cloudflare Pages),
   - `vercel.json` `headers`,
   - merge into the node adapter's `_headers.json` for prerendered routes of an SSR build.
   Per-page CSP is taken from each page's Astro `<meta>`.
5. CSP: `csp: 'astro'` turns on Astro's `security.csp` and completes it; `csp: { directives }`
   for a hand-written policy; `reportOnly`.
6. CLI `astro-security-headers check <url>`: fetches, grades A+..F, exits non-zero below a
   threshold, `--json`.

## Non-goals

- Computing script/style hashes (Astro does).
- SRI generation (see competitors).
- Editing the user's host config beyond the files named above; no Cloudflare/Netlify API calls.
- Astro < 6 (the CSP story differs; untested).
- COEP (`require-corp` breaks most third-party embeds; users can set it via `headers`).

## API

```ts
// astro.config.mjs
import securityHeaders from 'astro-security-headers';

export default defineConfig({
  integrations: [
    securityHeaders({
      preset: 'balanced',            // 'balanced' | 'strict' | 'off'
      csp: 'astro',                  // false | 'astro' | { directives, reportOnly, reportUri }
      hsts: { maxAge: 31536000, includeSubDomains: true, preload: false } , // or false
      headers: { 'X-Frame-Options': 'DENY', 'Cross-Origin-Resource-Policy': false },
      routes: { '/embed/*': { 'X-Frame-Options': false, 'Content-Security-Policy': "frame-ancestors *" } },
      static: { netlify: true, cloudflare: true, vercel: true }, // default: _headers always, vercel only if asked
    }),
  ],
});
```

CLI: `npx astro-security-headers check https://example.com [--json] [--min B]`.

## Competitors (checked on npm, 2026-10-06)

| Package | What | Gap vs. this |
|---|---|---|
| `@kindspells/astro-shield` 1.7.1 | SRI hashes + CSP for static & SSR | peer `astro ^4`, last published 2024-11; predates Astro's built-in CSP, so overlaps it; no HSTS/Referrer/Permissions presets, no `check` |
| `astro-security` 1.0.0 | RFC 9116 `security.txt` | different problem |
| `astro-headers` 0.0.7 | "configurable headers" | last published 2022-08, abandoned |

No package found that completes Astro's own CSP, covers static and SSR, and grades a deployed
site. Name `astro-security-headers` was free on npm on 2026-10-06.
