import { createPrismaClient } from '../src/database';
import { SignalDataSet, proto } from '@whiskeysockets/baileys';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { clearPostgresAuthState, usePostgresAuthState } from '../src/whatsapp/pg-auth-state';

describe.skipIf(!process.env.DATABASE_URL)('Postgres auth state (needs DATABASE_URL)', () => {
  const db = createPrismaClient();

  beforeEach(async () => {
    await clearPostgresAuthState(db);
  });

  afterAll(async () => {
    await clearPostgresAuthState(db);
    await db.$disconnect();
  });

  it('starts with fresh creds and keeps them across loads, buffers intact', async () => {
    const first = await usePostgresAuthState(db);
    const { creds } = first.state;
    expect(Buffer.isBuffer(creds.noiseKey.private)).toBe(true);
    creds.me = { id: '5511900000000:1@s.whatsapp.net' };
    await first.saveCreds();

    const again = (await usePostgresAuthState(db)).state.creds;
    expect(again.me?.id).toBe('5511900000000:1@s.whatsapp.net');
    expect(Buffer.isBuffer(again.noiseKey.private)).toBe(true);
    expect(Buffer.from(again.noiseKey.private)).toEqual(Buffer.from(creds.noiseKey.private));
    expect(again.registrationId).toBe(creds.registrationId);
  });

  it('gets, sets and deletes keys', async () => {
    const { keys } = (await usePostgresAuthState(db)).state;
    await keys.set({
      session: { a: Buffer.from([1, 2, 3]), b: Buffer.from([4]) },
      'sender-key-memory': { group: { 'x@s.whatsapp.net': true } },
    });

    const sessions = await keys.get('session', ['a', 'b', 'missing']);
    expect(Buffer.from(sessions.a)).toEqual(Buffer.from([1, 2, 3]));
    expect(Buffer.isBuffer(sessions.b)).toBe(true);
    expect(sessions.missing).toBeUndefined();
    expect(await keys.get('sender-key-memory', ['group'])).toEqual({ group: { 'x@s.whatsapp.net': true } });

    await keys.set({ session: { a: null, b: Buffer.from([5]) } });
    const after = await keys.get('session', ['a', 'b']);
    expect(after.a).toBeUndefined();
    expect(Buffer.from(after.b)).toEqual(Buffer.from([5]));
  });

  it('returns app-state-sync-key as a proto object', async () => {
    const { keys } = (await usePostgresAuthState(db)).state;
    const keyData = Buffer.from([9, 8, 7]);
    await keys.set({ 'app-state-sync-key': { k1: { keyData, timestamp: 1_700_000_000 } } });

    const { k1 } = await keys.get('app-state-sync-key', ['k1']);
    expect(k1).toBeInstanceOf(proto.Message.AppStateSyncKeyData);
    expect(Buffer.from(k1.keyData as Uint8Array)).toEqual(keyData);
  });

  it('clears the whole session', async () => {
    const auth = await usePostgresAuthState(db);
    await auth.saveCreds();
    await auth.state.keys.set({ session: { a: Buffer.from([1]) } });

    await clearPostgresAuthState(db);
    expect(await db.whatsAppAuth.count()).toBe(0);
  });

  it('writes nothing when one key in a batch fails', async () => {
    const { keys } = (await usePostgresAuthState(db)).state;
    await keys.set({ session: { old: Buffer.from([1]) } });

    // Postgres rejects a NUL character in JSON, so the second upsert fails.
    const bad = { session: { a: Buffer.from([1]), b: 'nul \u0000 byte', old: null } } as unknown as SignalDataSet;
    await expect(keys.set(bad)).rejects.toThrow('unsupported Unicode escape sequence');

    const rows = await db.whatsAppAuth.findMany();
    expect(rows.map((r) => r.id)).toEqual(['old']);
  });
});
