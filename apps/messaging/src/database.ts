import { PrismaClient } from '@prisma/client';
import { prismaLogLevel } from './settings';

const db = new PrismaClient({
  log: prismaLogLevel,
});

export default db;
