import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { createDb } from '../src/database';
import { WAMessage } from '@whiskeysockets/baileys';
import Long from 'long';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaMessageStore, toRow } from '../src/store/message-store';

// Obviously fake chat.
const JID = '5511900000000@s.whatsapp.net';

function textMessage(id: string, text: string): WAMessage {
  return {
    key: { remoteJid: JID, id, fromMe: false },
    message: { conversation: text },
    messageTimestamp: Long.fromNumber(1_700_000_000, true),
    pushName: 'Test Person',
  };
}

describe('toRow', () => {
  it('maps a text message', () => {
    const row = toRow(textMessage('ABC', 'hello'), 'live');
    expect(row).toMatchObject({
      remoteJid: JID,
      id: 'ABC',
      fromMe: false,
      pushName: 'Test Person',
      type: 'conversation',
      text: 'hello',
      source: 'live',
      timestamp: new Date(1_700_000_000_000),
    });
    expect((row!.raw as { messageTimestamp: unknown }).messageTimestamp).toBe('1700000000');
  });

  it('keeps media bytes as base64 in raw', () => {
    const msg: WAMessage = {
      key: { remoteJid: JID, id: 'IMG', fromMe: true },
      message: { imageMessage: { caption: 'x-ray', mediaKey: new Uint8Array([1, 2, 3]) } },
      messageTimestamp: 1_700_000_000,
    };
    const row = toRow(msg, 'history');
    expect(row).toMatchObject({ type: 'imageMessage', text: 'x-ray', fromMe: true });
    expect((row!.raw as any).message.imageMessage.mediaKey).toBe('AQID');
  });

  it('skips status broadcasts and messages without id', () => {
    expect(toRow({ key: { remoteJid: 'status@broadcast', id: 'S' } }, 'live')).toBeNull();
    expect(toRow({ key: { remoteJid: JID } }, 'live')).toBeNull();
  });
});

describe.skipIf(!process.env.DATABASE_URL)('PrismaMessageStore (needs DATABASE_URL)', () => {
  const db = createDb();
  const store = new PrismaMessageStore(db);

  beforeEach(async () => {
    await db.message.deleteMany({ where: { remoteJid: JID } });
  });

  afterAll(async () => {
    await db.message.deleteMany({ where: { remoteJid: JID } });
    await db.$disconnect();
  });

  it('is idempotent on message id across history and live', async () => {
    expect(await store.save([textMessage('A', 'one'), textMessage('B', 'two')], 'history')).toBe(2);
    expect(await store.save([textMessage('B', 'two'), textMessage('C', 'three')], 'live')).toBe(1);
    expect(await db.message.count({ where: { remoteJid: JID } })).toBe(3);
  });

  it('fills in a message first stored without content (decryption retry)', async () => {
    const stub: WAMessage = { ...textMessage('D', 'unused'), message: undefined, messageStubType: 1 };
    await store.save([stub], 'live');
    await store.save([textMessage('D', 'decrypted')], 'live');
    const row = await db.message.findUniqueOrThrow({ where: { remoteJid_id_fromMe: { remoteJid: JID, id: 'D', fromMe: false } } });
    expect(row).toMatchObject({ type: 'conversation', text: 'decrypted' });
  });

  it('does not overwrite stored content with a content-less copy', async () => {
    await store.save([textMessage('E', 'kept')], 'live');
    await store.save([{ ...textMessage('E', 'unused'), message: undefined }], 'history');
    const row = await db.message.findUniqueOrThrow({ where: { remoteJid_id_fromMe: { remoteJid: JID, id: 'E', fromMe: false } } });
    expect(row).toMatchObject({ text: 'kept', source: 'live' });
  });

  it('stores UTC timestamps whatever the session time zone', async () => {
    // One connection, so the SET TIME ZONE applies to the store's queries.
    const tzDb = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, max: 1 }) });
    try {
      await tzDb.$executeRawUnsafe("SET TIME ZONE 'America/Sao_Paulo'");
      const before = Date.now();
      await new PrismaMessageStore(tzDb).save([textMessage('TZ', 'tz')], 'live');
      const row = await db.message.findUniqueOrThrow({ where: { remoteJid_id_fromMe: { remoteJid: JID, id: 'TZ', fromMe: false } } });
      expect(row.timestamp).toEqual(new Date(1_700_000_000_000));
      expect(Math.abs(row.createdAt.getTime() - before)).toBeLessThan(60_000);
    } finally {
      await tzDb.$disconnect();
    }
  });

  it('keeps going when one row in a batch fails', async () => {
    const bad = textMessage('BAD', 'nul \u0000 byte');
    const saved = await store.save([textMessage('F', 'one'), bad, textMessage('G', 'two')], 'history');
    expect(saved).toBe(2);
    expect(await db.message.count({ where: { remoteJid: JID } })).toBe(2);
  });
});
