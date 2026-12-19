import { Prisma } from './generated/prisma/client';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var ${name}`);
  return value;
}

function optional(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

export function loadSettings() {
  const rawBackendUrl = optional('BACKEND_URL')?.replace(/\/+$/, '');
  return {
    port: parseInt(process.env.PORT ?? '3000', 10),
    token: required('MESSAGING_TOKEN'),
    baileysLogLevel: process.env.BAILEYS_LOG_LEVEL ?? 'warn',
    backendUrl: rawBackendUrl || null,
    serviceToken: optional('SERVICE_TOKEN'),
    syncFullHistory: process.env.SYNC_FULL_HISTORY === 'true',
  };
}

export const logLevel = process.env.LOG_LEVEL ?? 'info';

export const prismaLogLevel = process.env.PRISMA_LOG_LEVEL
  ? (process.env.PRISMA_LOG_LEVEL.split(',') as Prisma.LogLevel[])
  : (['warn', 'error'] as Prisma.LogLevel[]);
