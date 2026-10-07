export type Preset = 'balanced' | 'strict' | 'off';

export interface HstsOptions {
  /** Seconds. Default 31536000 (1 year); `strict` uses 63072000 (2 years). */
  maxAge?: number;
  includeSubDomains?: boolean;
  /** Adds `preload`. It is a long-lived commitment: see https://hstspreload.org before enabling. */
  preload?: boolean;
}

export interface CspOptions {
  /**
   * Directives written by hand, e.g. `{ 'img-src': ["'self'", 'data:'] }`.
   * With `csp: 'astro'` they only complete Astro's policy: `script-src`/`style-src` stay Astro's
   * (configure those through `security.csp` in your Astro config).
   */
  directives?: Record<string, string[] | string | true | false>;
  /** Sends `Content-Security-Policy-Report-Only` (Astro's own CSP has no report-only mode). */
  reportOnly?: boolean;
  /** Adds `report-uri`. */
  reportUri?: string;
}

/** Header value overrides. `false` removes the header. */
export type HeaderOverrides = Record<string, string | false>;

export interface StaticTargets {
  /** Write `_headers` (Netlify and Cloudflare Pages). Default `true`, except with `@astrojs/node`. */
  headersFile?: boolean;
  /**
   * `vercel.json`. `false` (default) does nothing; `true` writes `headers` into the project's
   * `vercel.json`, creating it when absent and refusing to clobber an existing `headers` array;
   * `'replace'` replaces that array (other keys are preserved).
   */
  vercel?: boolean | 'replace';
  /**
   * Write the `_headers.json` that `@astrojs/node` reads for prerendered pages. Default `true`
   * with `@astrojs/node`; only used if the adapter has `staticHeaders: true`.
   */
  node?: boolean;
}

export interface SecurityHeadersOptions {
  /** Default `balanced`. */
  preset?: Preset;
  /**
   * - unset (default): only the hardening directives that never depend on page content
   *   (`base-uri`, `object-src`, `frame-ancestors`, `upgrade-insecure-requests`).
   * - `false`: no CSP header at all.
   * - `'astro'`: turns on Astro's `security.csp` (script/style hashes) and completes it with the
   *   directives Astro does not manage, in SSR and in static builds.
   * - `{ … }`: a hand-written policy.
   */
  csp?: false | 'astro' | CspOptions;
  /** `false` removes HSTS. */
  hsts?: false | HstsOptions;
  /** Per-header overrides applied everywhere. */
  headers?: HeaderOverrides;
  /**
   * Per-path overrides, e.g. `{ '/embed/*': { 'X-Frame-Options': false } }`.
   * Patterns support a trailing `*` and are matched against the request path.
   */
  routes?: Record<string, HeaderOverrides>;
  /** Files to emit after the build. */
  static?: StaticTargets;
}

/** Serializable config shared with the middleware through a virtual module. */
export interface ResolvedConfig {
  /** Header → value for every response. Includes the CSP value when we own one. */
  headers: Record<string, string>;
  /** Which header carries our CSP, if any. */
  cspHeader: 'Content-Security-Policy' | 'Content-Security-Policy-Report-Only' | null;
  /** True when Astro's `security.csp` provides the base policy. */
  astroCsp: boolean;
  routes: Array<{ pattern: string; headers: HeaderOverrides }>;
}
