import { buildCsp } from './csp.js';
import type {
  HstsOptions,
  Preset,
  ResolvedConfig,
  SecurityHeadersOptions,
} from './options.js';

const CSP = 'Content-Security-Policy';
const CSP_RO = 'Content-Security-Policy-Report-Only';

const PRESETS: Record<Exclude<Preset, 'off'>, Record<string, string>> = {
  balanced: {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    // `-allow-popups` keeps the relation with popups the site opens itself (share dialogs, OAuth).
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    'Cross-Origin-Resource-Policy': 'same-site',
    'X-Permitted-Cross-Domain-Policies': 'none',
  },
  strict: {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy':
      'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Permitted-Cross-Domain-Policies': 'none',
  },
};

/** Directives that do not depend on which scripts or styles a page loads, so they are always safe. */
const BASE_CSP: Record<Exclude<Preset, 'off'>, Record<string, string[] | true>> = {
  balanced: {
    'base-uri': ["'self'"],
    'object-src': ["'none'"],
    'frame-ancestors': ["'self'"],
    'upgrade-insecure-requests': true,
  },
  strict: {
    'base-uri': ["'self'"],
    'object-src': ["'none'"],
    'frame-ancestors': ["'none'"],
    'form-action': ["'self'"],
    'upgrade-insecure-requests': true,
  },
};

const HSTS_DEFAULTS: Record<Exclude<Preset, 'off'>, Required<HstsOptions>> = {
  balanced: { maxAge: 31536000, includeSubDomains: true, preload: false },
  strict: { maxAge: 63072000, includeSubDomains: true, preload: true },
};

export function hstsValue(opts: HstsOptions): string {
  const parts = [`max-age=${opts.maxAge ?? 31536000}`];
  if (opts.includeSubDomains) parts.push('includeSubDomains');
  if (opts.preload) parts.push('preload');
  return parts.join('; ');
}

export class OptionsError extends Error {
  constructor(message: string) {
    super(`[astro-security-headers] ${message}`);
    this.name = 'OptionsError';
  }
}

/** Case-insensitive lookup that returns the canonical key already present in `target`. */
function findKey(target: Record<string, unknown>, name: string): string | undefined {
  const lower = name.toLowerCase();
  return Object.keys(target).find((k) => k.toLowerCase() === lower);
}

export function resolveConfig(options: SecurityHeadersOptions = {}): ResolvedConfig {
  const preset = options.preset ?? 'balanced';
  if (preset !== 'off' && !(preset in PRESETS)) {
    throw new OptionsError(`Unknown preset "${String(preset)}". Use "balanced", "strict" or "off".`);
  }

  const headers: Record<string, string> = {};
  let cspHeader: ResolvedConfig['cspHeader'] = null;
  const astroCsp = options.csp === 'astro';

  if (preset !== 'off') {
    Object.assign(headers, PRESETS[preset]);
    const hsts = options.hsts === undefined ? HSTS_DEFAULTS[preset] : options.hsts;
    if (hsts) headers['Strict-Transport-Security'] = hstsValue({ ...HSTS_DEFAULTS[preset], ...hsts });
  } else if (options.hsts) {
    headers['Strict-Transport-Security'] = hstsValue(options.hsts);
  }

  // --- CSP ---
  if (options.csp !== false) {
    const custom = typeof options.csp === 'object' ? options.csp : undefined;
    const directives: Record<string, string[] | string | true | false> = {
      ...(preset === 'off' ? {} : BASE_CSP[preset]),
      ...custom?.directives,
    };
    if (custom?.reportUri) directives['report-uri'] = [custom.reportUri];
    const value = buildCsp(directives);
    if (value) {
      cspHeader = custom?.reportOnly ? CSP_RO : CSP;
      headers[cspHeader] = value;
    }
  }
  if (astroCsp && cspHeader === null) cspHeader = CSP;

  // --- explicit per-header overrides ---
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    const existing = findKey(headers, name) ?? name;
    if (value === false) delete headers[existing];
    else headers[existing] = value;
  }
  cspHeader = findKey(headers, CSP_RO) ? CSP_RO : findKey(headers, CSP) || astroCsp ? CSP : null;

  const routes = Object.entries(options.routes ?? {}).map(([pattern, overrides]) => {
    if (!pattern.startsWith('/')) {
      throw new OptionsError(`Route pattern "${pattern}" must start with "/".`);
    }
    return { pattern, headers: overrides };
  });

  return { headers, cspHeader, astroCsp, routes };
}

/** Does `pattern` (exact, or ending in `*`) match `pathname`? */
export function matchesRoute(pattern: string, pathname: string): boolean {
  if (pattern.endsWith('*')) return pathname.startsWith(pattern.slice(0, -1));
  return pathname === pattern || pathname === pattern.replace(/\/$/, '') || `${pathname}/` === pattern;
}

/**
 * Effective headers for `pathname`: the global set with every matching route override applied
 * in declaration order (`false` removes a header).
 */
export function headersForPath(config: ResolvedConfig, pathname: string): Record<string, string> {
  const out = { ...config.headers };
  for (const route of config.routes) {
    if (!matchesRoute(route.pattern, pathname)) continue;
    for (const [name, value] of Object.entries(route.headers)) {
      const existing = findKey(out, name) ?? name;
      if (value === false) delete out[existing];
      else out[existing] = value;
    }
  }
  return out;
}
