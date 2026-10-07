import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { AstroIntegration } from 'astro';
import type { ResolvedConfig, SecurityHeadersOptions } from './options.js';
import { resolveConfig } from './resolve.js';
import {
  buildRules,
  renderHeadersFile,
  renderNodeHeaders,
  renderVercelHeaders,
  scanPages,
  type PageCsp,
} from './static.js';

export type {
  CspOptions,
  HeaderOverrides,
  HstsOptions,
  Preset,
  SecurityHeadersOptions,
  StaticTargets,
} from './options.js';

const VIRTUAL_ID = 'virtual:astro-security-headers/config';
const RESOLVED_VIRTUAL_ID = `\0${VIRTUAL_ID}`;
const NODE_HEADERS_FILE = '_headers.json';
const NAME = 'astro-security-headers';

export default function securityHeaders(options: SecurityHeadersOptions = {}): AstroIntegration {
  const config: ResolvedConfig = resolveConfig(options);
  const targets = options.static ?? {};

  let root = new URL('file:///');
  let outDir = root;
  let clientDir = root;
  let trailingSlash: 'always' | 'never' | 'ignore' = 'ignore';
  let adapterName: string | undefined;
  /** CSP per prerendered page when the adapter asked Astro for `staticHeaders` (no `<meta>` then). */
  const adapterCsp = new Map<string, string>();

  return {
    name: NAME,
    hooks: {
      'astro:config:setup': ({ addMiddleware, updateConfig, config: astroConfig, logger }) => {
        if (config.astroCsp && !astroConfig.security?.csp) {
          updateConfig({ security: { csp: true } });
        } else if (config.astroCsp) {
          logger.debug("Astro's security.csp is already configured: leaving it as is.");
        }

        updateConfig({
          vite: {
            plugins: [
              {
                name: `${NAME}:config`,
                resolveId: (id: string) => (id === VIRTUAL_ID ? RESOLVED_VIRTUAL_ID : null),
                load: (id: string) =>
                  id === RESOLVED_VIRTUAL_ID ? `export default ${JSON.stringify(config)};` : null,
              },
            ],
          },
        });

        addMiddleware({
          entrypoint: fileURLToPath(new URL('./middleware.js', import.meta.url)),
          order: 'pre',
        });
      },

      'astro:config:done': ({ config: astroConfig }) => {
        root = astroConfig.root;
        outDir = astroConfig.outDir;
        clientDir = astroConfig.build.client;
        trailingSlash = astroConfig.trailingSlash;
        adapterName = astroConfig.adapter?.name;
      },

      'astro:build:generated': ({ routeToHeaders }) => {
        adapterCsp.clear();
        for (const [pathname, { headers }] of routeToHeaders) {
          const csp = headers.get('content-security-policy');
          if (csp) adapterCsp.set(normalize(pathname), csp);
        }
      },

      'astro:build:done': async ({ logger }) => {
        const dir = [clientDir, outDir].map((u) => fileURLToPath(u)).find((d) => existsSync(d));
        if (!dir) return;
        const pages: PageCsp[] = (await scanPages(dir)).map((p) => ({
          ...p,
          csp: p.csp ?? adapterCsp.get(normalize(p.pathname)) ?? null,
        }));
        const rules = buildRules(config, pages, { trailingSlash });

        const wantHeadersFile = targets.headersFile ?? adapterName !== '@astrojs/node';
        if (wantHeadersFile) {
          await writeFile(join(dir, '_headers'), renderHeadersFile(rules));
          logger.info(`wrote _headers (${rules.length} rules)`);
        }

        if (targets.vercel) {
          await writeVercel(fileURLToPath(root), renderVercelHeaders(rules), targets.vercel, logger);
        }

        if ((targets.node ?? true) && adapterName === '@astrojs/node' && pages.length > 0) {
          const file = join(fileURLToPath(outDir), NODE_HEADERS_FILE);
          await mkdir(fileURLToPath(outDir), { recursive: true });
          await writeFile(file, JSON.stringify(renderNodeHeaders(config, pages), null, 2));
          logger.info(`wrote ${NODE_HEADERS_FILE} for @astrojs/node (${pages.length} prerendered pages); it is only read with node({ staticHeaders: true })`);
        }
      },
    },
  };
}

/** Astro keys `routeToHeaders` without the trailing slash, the built files with it. */
function normalize(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
}

async function writeVercel(
  root: string,
  headers: ReturnType<typeof renderVercelHeaders>,
  mode: true | 'replace',
  logger: { info(m: string): void; warn(m: string): void },
): Promise<void> {
  const file = join(root, 'vercel.json');
  let current: Record<string, unknown> = {};
  if (existsSync(file)) {
    current = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    if (Array.isArray(current.headers) && current.headers.length > 0 && mode !== 'replace') {
      logger.warn(
        'vercel.json already has a "headers" array: not touching it. Use static.vercel: "replace" to let this integration own it.',
      );
      return;
    }
  }
  await writeFile(file, `${JSON.stringify({ ...current, headers }, null, 2)}\n`);
  logger.info('wrote headers into vercel.json');
}
