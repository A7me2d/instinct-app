import type { VercelRequest, VercelResponse } from '@vercel/node';

type Handler = (req: VercelRequest, res: VercelResponse) => unknown;

/**
 * One Vercel function serving several paths, e.g. /api/push/[action].ts for /api/push/check and
 * /api/push/seen. The Hobby plan allows 12 functions per deployment; grouping keeps us under it
 * while the URLs stay the same.
 */
export function dispatch(param: string, routes: Record<string, Handler>): Handler {
  return (req, res) => {
    const name = String(req.query[param] ?? '');
    const route = Object.hasOwn(routes, name) ? routes[name] : undefined;
    if (!route) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    return route(req, res);
  };
}
