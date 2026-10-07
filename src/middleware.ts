import type { MiddlewareHandler } from 'astro';
// Provided by the integration's Vite plugin (see `index.ts`).
// @ts-expect-error virtual module
import config from 'virtual:astro-security-headers/config';
import { applySecurityHeaders } from './apply.js';
import type { ResolvedConfig } from './options.js';

export const onRequest: MiddlewareHandler = async (context, next) => {
  const response = await next();
  return applySecurityHeaders(response, context.url.pathname, config as ResolvedConfig);
};
