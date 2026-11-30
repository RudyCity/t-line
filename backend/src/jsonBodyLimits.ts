import express, { type Express, type NextFunction, type Request, type Response } from 'express';

/**
 * Routes that legitimately receive JSON larger than body-parser's 100 KB default.
 *
 * Keep the default tight: every entry here widens the accepted payload of one
 * endpoint, so a missing entry fails loudly (413 with an actionable hint) instead
 * of silently accepting unbounded bodies. An entry documents *why* the endpoint
 * needs more room; that reason is reused in logs and in the 413 response.
 */
export interface JsonBodyLimitRule {
  /** Mount path. Matches exactly, or as a segment-aligned prefix. */
  path: string;
  /** body-parser `limit` value. */
  limit: string;
  /** Why this endpoint needs more than the default. */
  reason: string;
}

export const DEFAULT_JSON_LIMIT = '100kb';

export const JSON_BODY_LIMIT_RULES: readonly JsonBodyLimitRule[] = [
  {
    path: '/api/sync/state',
    limit: '2mb',
    reason: 'persisted tabs, terminal instances and saved prompts',
  },
  {
    path: '/api/fs/write',
    limit: '10mb',
    reason: 'editor file contents saved back to disk',
  },
  {
    path: '/api/superagent/sessions',
    limit: '2mb',
    reason: 'session metadata carrying turn history',
  },
  {
    path: '/api/superagent/history',
    limit: '2mb',
    reason: 'prompt history upload',
  },
  {
    path: '/api/superagent/input-history',
    limit: '2mb',
    reason: 'input history upload',
  },
  {
    path: '/api/superagent/memory',
    limit: '2mb',
    reason: 'memory entries forwarded to Core',
  },
  {
    path: '/api/superagent/documents',
    limit: '5mb',
    reason: 'document content forwarded to Core',
  },
  {
    path: '/api/superagent/studio',
    limit: '4mb',
    reason: 'Studio JSON, whose per-route caps (1 MB / 1.6 MB / 3 MB) are enforced by the proxy',
  },
];

/** Rule that owns `pathname`, or null when the default limit applies. */
export function matchJsonBodyLimit(pathname: string): JsonBodyLimitRule | null {
  return (
    JSON_BODY_LIMIT_RULES.find(
      (rule) => pathname === rule.path || pathname.startsWith(`${rule.path}/`),
    ) ?? null
  );
}

/** Effective JSON body limit for a request path. */
export function resolveJsonLimit(pathname: string): string {
  return matchJsonBodyLimit(pathname)?.limit ?? DEFAULT_JSON_LIMIT;
}

/**
 * Mount the scoped parsers before the global one. body-parser marks an already
 * parsed request, so the global parser below skips bodies handled here.
 */
export function mountJsonBodyParsers(app: Express): void {
  for (const rule of JSON_BODY_LIMIT_RULES) {
    app.use(rule.path, express.json({ limit: rule.limit }));
  }
  app.use(express.json());
}

/**
 * body-parser failures used to reach Express' default handler, which only wrote a
 * stack trace and returned a bare 413/400. Answer with JSON that names the limit
 * and the endpoint so the desktop client can explain the failure.
 */
export function createJsonBodyErrorHandler() {
  return (err: any, req: Request, res: Response, next: NextFunction) => {
    if (err?.type === 'entity.too.large') {
      const rule = matchJsonBodyLimit(req.path);
      const limit = rule?.limit ?? DEFAULT_JSON_LIMIT;
      console.warn(
        `[body] rejected oversized request: ${req.method} ${req.originalUrl} content-length=${req.headers['content-length'] ?? 'unknown'} limit=${limit}${rule ? ` note="${rule.reason}"` : ''}`,
      );
      res.status(413).json({
        error: 'Request payload too large',
        endpoint: req.path,
        limit,
        hint: rule
          ? `${rule.path} accepts up to ${rule.limit} (${rule.reason}).`
          : `This endpoint accepts up to ${DEFAULT_JSON_LIMIT} of JSON.`,
      });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Invalid JSON body' });
      return;
    }
    next(err);
  };
}
