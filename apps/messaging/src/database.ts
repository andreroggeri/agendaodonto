import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';
import { prismaLogLevel } from './settings';

/** Prisma 5 gave up on a connection after 5 s; the pg driver waits forever by default. */
const CONNECTION_TIMEOUT_MS = 5_000;

/**
 * A Prisma client on the pg driver. `max` caps the connection pool (e.g. 1 to pin one session).
 *
 * The pg driver ignores `?schema=` in DATABASE_URL, so it is passed on explicitly: to Prisma for
 * model queries, and as the connection's search_path for our raw SQL.
 */
export function createPrismaClient(options: { max?: number } = {}): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  // Only the query string, not `new URL`: pg also accepts hostless socket URLs (`postgresql://u@/db?host=/run/pg`).
  const withoutFragment = connectionString?.split('#')[0] ?? '';
  const queryStart = withoutFragment.indexOf('?');
  const query = queryStart === -1 ? '' : withoutFragment.slice(queryStart + 1);
  const schema = new URLSearchParams(query).get('schema') ?? undefined;
  const adapter = new PrismaPg(
    {
      connectionString,
      max: options.max,
      connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
      ...(schema && { options: `-c search_path=${searchPathOption(schema)}` }),
    },
    { schema },
  );
  return new PrismaClient({ adapter, log: prismaLogLevel });
}

/**
 * The schema as a quoted identifier (so Postgres keeps its case, as Prisma does), escaped for
 * startup options, where a space ends the value unless a backslash precedes it.
 */
function searchPathOption(schema: string): string {
  const identifier = `"${schema.replace(/"/g, '""')}"`;
  return identifier.replace(/\\/g, '\\\\').replace(/\s/g, (c) => `\\${c}`);
}
