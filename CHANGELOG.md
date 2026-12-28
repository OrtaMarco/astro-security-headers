# Changelog

## 0.1.0 — 2026-12-27

- `securityHeaders()` Astro integration with `balanced` / `strict` / `off` presets, per-header
  and per-route overrides.
- SSR middleware that completes Astro's `security.csp` header instead of replacing it, never
  overrides headers a route set, and keeps document-only headers off non-HTML responses.
- Static output: `_headers` (Netlify, Cloudflare Pages), `vercel.json`, and the `_headers.json`
  read by `@astrojs/node` (`staticHeaders: true`) so prerendered pages get headers too.
- Per-page CSP for static builds, read from Astro's `<meta>` / `routeToHeaders`.
- `astro-security-headers check <url>` CLI: grade A+..F, `--json`, `--min`.
