import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';
import { prismaLogLevel } from './settings';

/** A Prisma client on the pg driver. `max` caps the connection pool (e.g. 1 to pin one session). */
export function createPrismaClient(options: { max?: number } = {}): PrismaClient {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL, max: options.max });
  return new PrismaClient({ adapter, log: prismaLogLevel });
}
