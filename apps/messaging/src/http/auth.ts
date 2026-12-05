import { createHash, timingSafeEqual } from 'crypto';
import { createMiddleware } from 'hono/factory';

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

/** Checks `Authorization: Bearer <token>` in constant time. */
export function requireToken(token: string) {
  const expected = digest(token);
  return createMiddleware(async (c, next) => {
    const header = c.req.header('authorization') ?? '';
    const given = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
    if (!given || !timingSafeEqual(digest(given), expected)) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    await next();
  });
}
