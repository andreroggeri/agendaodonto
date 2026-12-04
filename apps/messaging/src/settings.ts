import { Prisma } from '@prisma/client';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var ${name}`);
  return value;
}

export function loadSettings() {
  return {
    port: parseInt(process.env.PORT ?? '3000', 10),
    token: required('MESSAGING_TOKEN'),
    authDir: process.env.WHATSAPP_AUTH_DIR ?? './whatsapp-session',
    baileysLogLevel: process.env.BAILEYS_LOG_LEVEL ?? 'warn',
  };
}

export const logLevel = process.env.LOG_LEVEL ?? 'info';

export const prismaLogLevel = process.env.PRISMA_LOG_LEVEL
  ? (process.env.PRISMA_LOG_LEVEL.split(',') as Prisma.LogLevel[])
  : (['warn', 'error'] as Prisma.LogLevel[]);
