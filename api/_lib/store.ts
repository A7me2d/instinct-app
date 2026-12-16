/**
 * Minimal client for Upstash Redis over its REST API (what Vercel's "Upstash for Redis"
 * integration sets up). Only push notifications use it; the rest of the app stays stateless.
 */

type Command = (string | number)[];

function config(): { url: string; token: string } | undefined {
  const url = process.env['KV_REST_API_URL'] || process.env['UPSTASH_REDIS_REST_URL'];
  const token = process.env['KV_REST_API_TOKEN'] || process.env['UPSTASH_REDIS_REST_TOKEN'];
  return url && token ? { url: url.replace(/\/$/, ''), token } : undefined;
}

export function storeConfigured(): boolean {
  return Boolean(config());
}

/** Runs the commands in one round trip and returns each one's result, throwing on any error. */
export async function redis(commands: Command[]): Promise<unknown[]> {
  const cfg = config();
  if (!cfg) {
    throw new Error('Redis is not configured');
  }
  const response = await fetch(`${cfg.url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands.map((c) => c.map(String))),
  });
  if (!response.ok) {
    throw new Error(`Redis answered ${response.status}`);
  }
  const results = (await response.json()) as { result?: unknown; error?: string }[];
  return results.map((r) => {
    if (r.error) {
      throw new Error(`Redis error: ${r.error}`);
    }
    return r.result;
  });
}
