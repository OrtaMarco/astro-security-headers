import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { mergeCsp } from './csp.js';
import type { HeaderOverrides, ResolvedConfig } from './options.js';
import { headersForPath } from './resolve.js';

export interface PageCsp {
  /** URL path of the page, e.g. `/about/`. */
  pathname: string;
  /** The policy Astro put in the page's `<meta http-equiv="content-security-policy">`, if any. */
  csp: string | null;
}

/** One block of a headers file. `remove` lists headers to detach (`! Name` in `_headers`). */
export interface Rule {
  source: string;
  headers: Record<string, string>;
  remove: string[];
}

const META_CSP = /<meta\b[^>]*\bhttp-equiv=["']?content-security-policy["']?[^>]*>/i;

function decodeAttr(value: string): string {
  return value
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** Returns the policy of the Astro `<meta>` CSP in `html`, or `null`. */
export function extractMetaCsp(html: string): string | null {
  const tag = META_CSP.exec(html)?.[0];
  if (!tag) return null;
  const content = /\bcontent=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
  const raw = content?.[1] ?? content?.[2] ?? content?.[3];
  return raw === undefined ? null : decodeAttr(raw);
}

async function* walk(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.name.endsWith('.html')) yield full;
  }
}

/** Maps a built HTML file to the URL path it is served at. */
export function htmlFileToPathname(relativeFile: string): string {
  const posix = relativeFile.split(sep).join('/');
  if (posix === 'index.html') return '/';
  if (posix.endsWith('/index.html')) return `/${posix.slice(0, -'index.html'.length)}`;
  return `/${posix}`;
}

function byRootFirst(a: PageCsp, b: PageCsp): number {
  return a.pathname === '/' ? -1 : b.pathname === '/' ? 1 : a.pathname.localeCompare(b.pathname);
}

/** Reads every built HTML page under `dir` and the Astro CSP `<meta>` it carries, if any. */
export async function scanPages(dir: string): Promise<PageCsp[]> {
  const pages: PageCsp[] = [];
  for await (const file of walk(dir)) {
    const csp = extractMetaCsp(await readFile(file, 'utf8'));
    pages.push({ pathname: htmlFileToPathname(relative(dir, file)), csp });
  }
  // Stable output, root first (the node adapter matches `includes()` on the first entry).
  return pages.sort(byRootFirst);
}

function splitOverrides(overrides: HeaderOverrides): Pick<Rule, 'headers' | 'remove'> {
  const headers: Record<string, string> = {};
  const remove: string[] = [];
  for (const [name, value] of Object.entries(overrides)) {
    if (value === false) remove.push(name);
    else headers[name] = value;
  }
  return { headers, remove };
}

const CSP_NAME = 'content-security-policy';

function cspKey(headers: Record<string, string>): string | undefined {
  return Object.keys(headers).find((k) => k.toLowerCase() === CSP_NAME);
}

/**
 * Builds the rules for a static host.
 *
 * Page-specific CSPs (they carry Astro's hashes) are emitted as their own blocks that hold
 * *only* the CSP, and the global block drops its CSP in that case: no header is ever set by two
 * matching blocks, so hosts that join duplicates cannot produce a doubled policy.
 */
export function buildRules(
  config: ResolvedConfig,
  pages: PageCsp[],
  opts: { trailingSlash?: 'always' | 'never' | 'ignore' } = {},
): Rule[] {
  const rules: Rule[] = [];
  const global = { ...config.headers };
  const gKey = cspKey(global);
  const ourCsp = gKey ? global[gKey] : undefined;

  const perPage = pages
    .filter((p): p is { pathname: string; csp: string } => p.csp !== null)
    .map((page) => {
      const override = headersForPath(config, page.pathname);
      const key = cspKey(override);
      return {
        pathname: page.pathname,
        name: key ?? 'Content-Security-Policy',
        value: mergeCsp(page.csp, key ? override[key] : ourCsp),
      };
    });

  // Astro unifies the hashes of the whole site, so most sites end up with one policy for every
  // page: that one goes in the global block. Otherwise each page gets its own block.
  const distinct = new Set(perPage.map((p) => p.value));
  const uniform = perPage.length > 0 && distinct.size === 1;
  if (uniform) {
    const first = perPage[0]!;
    if (gKey) delete global[gKey];
    global[first.name] = first.value;
  } else if (perPage.length > 0 && gKey) {
    delete global[gKey];
  }
  rules.push({ source: '/*', headers: global, remove: [] });

  for (const route of config.routes) {
    const { headers, remove } = splitOverrides(route.headers);
    rules.push({ source: route.pattern, headers, remove });
  }

  if (!uniform) {
    for (const page of perPage) {
      const sources = new Set([page.pathname]);
      if (opts.trailingSlash !== 'always' && page.pathname !== '/' && page.pathname.endsWith('/')) {
        sources.add(page.pathname.slice(0, -1));
      }
      for (const source of sources) rules.push({ source, headers: { [page.name]: page.value }, remove: [] });
    }
  }
  return rules;
}

/** Netlify / Cloudflare Pages `_headers`. */
export function renderHeadersFile(rules: Rule[]): string {
  const blocks = rules
    .filter((r) => Object.keys(r.headers).length > 0 || r.remove.length > 0)
    .map((r) => {
      const lines = [r.source];
      for (const name of r.remove) lines.push(`  ! ${name}`);
      for (const [name, value] of Object.entries(r.headers)) lines.push(`  ${name}: ${value}`);
      return lines.join('\n');
    });
  return `# Generated by astro-security-headers. Do not edit: it is rewritten on every build.\n\n${blocks.join('\n\n')}\n`;
}

export interface VercelHeaderEntry {
  source: string;
  headers: Array<{ key: string; value: string }>;
}

/** `/embed/*` → `embed/` (used inside a negative lookahead). */
function lookaheadPrefix(pattern: string): string {
  return pattern.replace(/^\//, '').replace(/\*$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function vercelSource(pathname: string): string {
  const escaped = pathname.replace(/[.+*?^${}()|[\]\\]/g, '\\$&');
  return escaped.length > 1 && escaped.endsWith('/') ? `${escaped.slice(0, -1)}(/)?` : escaped;
}

/**
 * Vercel's `headers` has no way to detach a header and applies every matching entry, so the
 * global entry is split with a negative lookahead to leave out the paths that have overrides.
 */
export function renderVercelHeaders(rules: Rule[]): VercelHeaderEntry[] {
  const [global, ...rest] = rules;
  if (!global) return [];
  const overrides = rest.filter((r) => r.source.includes('*') || r.remove.length > 0);
  const entries: VercelHeaderEntry[] = [];
  const toList = (h: Record<string, string>) => Object.entries(h).map(([key, value]) => ({ key, value }));

  const exclude = overrides.map((r) => lookaheadPrefix(r.source)).filter(Boolean);
  const globalSource = exclude.length > 0 ? `/((?!(?:${exclude.join('|')})).*)` : '/(.*)';
  if (Object.keys(global.headers).length > 0) entries.push({ source: globalSource, headers: toList(global.headers) });

  for (const rule of rest) {
    const isOverride = overrides.includes(rule);
    if (isOverride) {
      // Re-apply the globals the override did not remove or replace.
      const merged = { ...global.headers };
      for (const name of rule.remove) {
        for (const k of Object.keys(merged)) if (k.toLowerCase() === name.toLowerCase()) delete merged[k];
      }
      Object.assign(merged, rule.headers);
      entries.push({ source: rule.source.replace(/\*$/, ':path*'), headers: toList(merged) });
    } else {
      entries.push({ source: vercelSource(rule.source), headers: toList(rule.headers) });
    }
  }
  return entries;
}

export interface NodeHeadersEntry {
  pathname: string;
  headers: Array<{ key: string; value: string }>;
}

/**
 * Entries for the `_headers.json` that `@astrojs/node` reads when `staticHeaders: true`.
 * Prerendered pages of an SSR build are served by the adapter before middleware runs, so this
 * is the only place their headers can come from. Root goes first: the adapter matches with
 * `entry.pathname.includes(requestPath)`, so a `/` request would otherwise hit the first entry.
 */
export function renderNodeHeaders(config: ResolvedConfig, pages: PageCsp[]): NodeHeadersEntry[] {
  const ordered = [...pages].sort(byRootFirst);
  return ordered.map(({ pathname, csp: astro }) => {
    const headers = { ...headersForPath(config, pathname) };
    const key = cspKey(headers);
    if (astro) headers[key ?? 'Content-Security-Policy'] = mergeCsp(astro, key ? headers[key] : undefined);
    return { pathname, headers: Object.entries(headers).map(([k, value]) => ({ key: k, value })) };
  });
}
