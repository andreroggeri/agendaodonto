import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { prismaLogLevel } from './settings';

export function createDb(url = process.env.DATABASE_URL): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }), log: prismaLogLevel });
}

const db = createDb();

export default db;
