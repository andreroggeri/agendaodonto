import { PrismaClient } from '@prisma/client';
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
    expect((row?.raw as { messageTimestamp: unknown }).messageTimestamp).toBe('1700000000');
  });

  it('keeps media bytes as base64 in raw', () => {
    const msg: WAMessage = {
      key: { remoteJid: JID, id: 'IMG', fromMe: true },
      message: { imageMessage: { caption: 'x-ray', mediaKey: new Uint8Array([1, 2, 3]) } },
      messageTimestamp: 1_700_000_000,
    };
    const row = toRow(msg, 'history');
    expect(row).toMatchObject({ type: 'imageMessage', text: 'x-ray', fromMe: true });
    expect((row?.raw as any).message.imageMessage.mediaKey).toBe('AQID');
  });

  it('skips status broadcasts and messages without id', () => {
    expect(toRow({ key: { remoteJid: 'status@broadcast', id: 'S' } }, 'live')).toBeNull();
    expect(toRow({ key: { remoteJid: JID } }, 'live')).toBeNull();
  });
});

describe.skipIf(!process.env.DATABASE_URL)('PrismaMessageStore (needs DATABASE_URL)', () => {
  const db = new PrismaClient();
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
});
