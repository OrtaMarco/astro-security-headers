# astro-security-headers

Security headers for Astro that actually reach the browser — in SSR **and** in prerendered/static
pages — and a command that grades the result on your deployed site.

*Versión en español: [README.es.md](./README.es.md).*

## Installation

Requires Node >= 22.12.0. In your Astro project:

```bash
npm install astro-security-headers
```

To grade a deployed site without adding the package to a project:

```bash
npx astro-security-headers check https://your-site.example
```

### Run the CLI from a local checkout

To work on the source or try unreleased changes. Requires Node >= 22.23.4. From the repository root:

```bash
npm ci
npm run build   # compiles src/ to dist/
node dist/cli.js check https://your-site.example
```

`dist/` is not committed, so build again after changing or updating the source.
`node dist/cli.js --help` lists the options.

## Usage in Astro

With the package installed in your project:

```js
// astro.config.mjs
import { defineConfig } from 'astro/config';
import securityHeaders from 'astro-security-headers';

export default defineConfig({
  integrations: [securityHeaders({ csp: 'astro' })],
});
```

## Why

A site can ship with no security headers at all and nothing complains. Typical ways it happens:

- Your middleware sets headers, but **prerendered pages never go through middleware** — the
  adapter or host serves them first.
- Your middleware early-returns for some feature (maintenance mode, redirects) before it reaches
  the header block.
- You turn on Astro's [`security.csp`](https://docs.astro.build/en/reference/configuration-reference/#securitycsp)
  and a middleware that only sets *its own* CSP "if the route has none" silently loses
  `frame-ancestors`, `object-src`, `base-uri` and `upgrade-insecure-requests`. A `<meta>` CSP can't
  carry `frame-ancestors` at all.

## What it does

| Mode | How headers are delivered |
|---|---|
| SSR (any adapter) | A middleware (`order: 'pre'`) sets headers on every response, never overriding what a route already set, and **merges** Astro's CSP header with the extra directives. |
| Static → Netlify / Cloudflare Pages | Writes `_headers` into the build output. |
| Static → Vercel | Writes `headers` into `vercel.json` (opt-in, see below). |
| SSR build with `@astrojs/node` + prerendered pages | Writes the `_headers.json` the adapter reads with `staticHeaders: true`. |

It does **not** compute script/style hashes: that is what Astro's `security.csp` does. With
`csp: 'astro'` this package turns that option on and *completes* the policy it produces.

### Presets

| Header | `balanced` (default) | `strict` |
|---|---|---|
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | `max-age=63072000; includeSubDomains; preload` |
| `X-Content-Type-Options` | `nosniff` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | same |
| `Permissions-Policy` | camera, microphone, geolocation, payment, usb denied | + accelerometer, gyroscope, magnetometer |
| `Cross-Origin-Opener-Policy` | `same-origin-allow-popups` | `same-origin` |
| `Cross-Origin-Resource-Policy` | `same-site` | `same-origin` |
| `X-Frame-Options` | `SAMEORIGIN` | `DENY` |
| `X-Permitted-Cross-Domain-Policies` | `none` | `none` |
| CSP (content-independent part) | `base-uri 'self'; object-src 'none'; frame-ancestors 'self'; upgrade-insecure-requests` | + `form-action 'self'`, `frame-ancestors 'none'` |

> `strict` asks for HSTS **preload**. Preloading is hard to undo — read
> [hstspreload.org](https://hstspreload.org) first, or set `hsts: { preload: false }`.

## Options

```ts
securityHeaders({
  preset: 'balanced',                 // 'balanced' | 'strict' | 'off'
  csp: 'astro',                       // undefined | false | 'astro' | { directives, reportOnly, reportUri }
  hsts: { maxAge: 31536000, includeSubDomains: true, preload: false }, // or false
  headers: {                          // per-header override; false removes it
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Resource-Policy': false,
  },
  routes: {                           // per-path override, trailing * supported
    '/embed/*': {
      'X-Frame-Options': false,
      'Content-Security-Policy': 'frame-ancestors *',
    },
  },
  static: {
    headersFile: true,                // _headers (default true, except with @astrojs/node)
    vercel: false,                    // true | 'replace'
    node: true,                       // _headers.json for @astrojs/node
  },
});
```

### CSP

- `undefined` (default): only the directives that don't depend on page content.
- `'astro'`: enables `security.csp` (if you didn't) and completes Astro's policy. Tune `script-src` /
  `style-src` through Astro's own `security.csp` options. Astro's directives always win on conflict.
- `{ directives }`: hand-written policy. `reportOnly: true` sends `Content-Security-Policy-Report-Only`.
- `false`: no CSP header.

Astro's `security.csp` has [documented limitations](https://docs.astro.build/en/reference/configuration-reference/#securitycsp)
(e.g. `<ClientRouter />`, external scripts). Roll out with `csp: { reportOnly: true, … }` first if
you are unsure.

### Using it with `@astrojs/node`

```js
adapter: node({ mode: 'standalone', staticHeaders: true }),
integrations: [securityHeaders({ csp: 'astro' })],
```

Without `staticHeaders: true` the adapter serves prerendered pages **without** these headers (they
never reach the middleware). With it, the adapter reads the `_headers.json` this package writes.

### Vercel

`static.vercel: true` writes `headers` into the project's `vercel.json` (creating it if needed). If
the file already has a `headers` array it is left alone and a warning is printed; use
`static.vercel: 'replace'` to let this package own that array. Other keys are preserved.

### Netlify / Cloudflare Pages notes

- A header is never emitted by two matching blocks, so hosts that join duplicates can't produce a
  doubled CSP.
- Route overrides that remove a header use the `! Header-Name` detach syntax.

## `check` — grade a deployed site

Illustrative output (from a built local checkout, use `node dist/cli.js` instead of
`npx astro-security-headers`):

```
$ npx astro-security-headers check https://example.com --min B
https://example.com/  (HTTP 200)
Grade A  ·  92/100

  ✔ Content-Security-Policy          25/25  Strong policy.
  ✔ Strict-Transport-Security        20/20  HSTS with includeSubDomains.
  ✔ X-Content-Type-Options           10/10  nosniff.
  …
```

Options: `--json`, `--min <A+|A|B|C|D|F>` (exit code 1 below it, handy in CI), `--timeout <ms>`.
Also exported: `import { checkUrl, gradeHeaders } from 'astro-security-headers/check'`.

The scale is this project's own (100 points: CSP 25, HSTS 20, nosniff/Referrer/frame/Permissions
10 each, COOP/CORP/no version leak 5 each; `A+` needs 100 and a policy without `'unsafe-inline'`).
It is **not** securityheaders.com's algorithm.

## Compatibility

Tested with Astro 7.3.6 and `@astrojs/node` 11.1.7 on Node 22 and 24. The peer range also lists Astro 6
(where `security.csp` became stable) but it has not been tested there yet. Cloudflare, Vercel and
Netlify *adapters* are not exercised in the test suite; the static `_headers` / `vercel.json` output
is, but its behaviour on those hosts follows their documentation, not an end-to-end deploy.

## Alternatives

- [`@kindspells/astro-shield`](https://github.com/KindSpells/astro-shield) — SRI hashes and CSP. Its
  peer dependency is `astro ^4` and predates Astro's built-in CSP.
- Hand-written `_headers` / middleware — fine, until the three copies drift.

## Development

```bash
npm ci
npm test        # builds, then runs unit + fixture-build + CLI tests
```

The fixture tests build a static and an SSR (`@astrojs/node`) Astro project and spawn the SSR server on
port 48731.

## License

MIT © Marco Orta
