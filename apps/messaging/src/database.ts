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
  const schema = connectionString ? (new URL(connectionString).searchParams.get('schema') ?? undefined) : undefined;
  const adapter = new PrismaPg(
    {
      connectionString,
      max: options.max,
      connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
      ...(schema && { options: `-c search_path=${schema}` }),
    },
    { schema },
  );
  return new PrismaClient({ adapter, log: prismaLogLevel });
}
