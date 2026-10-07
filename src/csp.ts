/** A parsed policy: directive name (lowercase) → source list. Valueless directives map to `[]`. */
export type CspDirectives = Map<string, string[]>;

export function parseCsp(policy: string): CspDirectives {
  const out: CspDirectives = new Map();
  for (const part of policy.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    const [name, ...values] = tokens;
    if (!name) continue;
    const key = name.toLowerCase();
    // Per the CSP spec, a repeated directive is ignored: the first one wins.
    if (!out.has(key)) out.set(key, values);
  }
  return out;
}

export function serializeCsp(directives: CspDirectives): string {
  return [...directives].map(([name, values]) => [name, ...values].join(' ')).join('; ');
}

/**
 * Completes `base` with the directives of `extra` that `base` does not define.
 *
 * `base` is normally the policy Astro generated (it holds the script/style hashes and must not
 * be altered); `extra` is ours (`frame-ancestors`, `object-src`, ...). On conflict `base` wins.
 */
export function mergeCsp(base: string | null | undefined, extra: string | null | undefined): string {
  const merged = parseCsp(base ?? '');
  for (const [name, values] of parseCsp(extra ?? '')) {
    if (!merged.has(name)) merged.set(name, values);
  }
  return serializeCsp(merged);
}

/** Directives that browsers ignore inside `<meta http-equiv="content-security-policy">`. */
export const HEADER_ONLY_DIRECTIVES = ['frame-ancestors', 'report-uri', 'sandbox'] as const;

/** Turns `{ 'script-src': ["'self'"], 'upgrade-insecure-requests': true }` into a policy string. */
export function buildCsp(directives: Record<string, string[] | string | true | false>): string {
  const parts: string[] = [];
  for (const [name, value] of Object.entries(directives)) {
    if (value === false) continue;
    if (value === true) parts.push(name);
    else parts.push([name, ...(Array.isArray(value) ? value : [value])].join(' '));
  }
  return parts.join('; ');
}
