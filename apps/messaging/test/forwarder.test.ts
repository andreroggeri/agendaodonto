import { PrismaClient } from '../src/generated/prisma/client';
import { WAMessage } from '@whiskeysockets/baileys';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  FetchFn,
  HttpMessageForwarder,
  IngestMessage,
  ReminderLookup,
  isOneToOneJid,
  phoneFromJid,
} from '../src/ingest/forwarder';
import logger from '../src/logging';
import { loadSettings } from '../src/settings';
import { SendLedger } from '../src/store/send-ledger';

const BACKEND = 'https://backend.internal:8000';
const TOKEN = 'test-service-token';
const JID = '5511900000001@s.whatsapp.net';
const TS = 1_796_558_400; // 2026-12-06T12:00:00.000Z

function msg(o: Record<string, string | boolean | null> = {}, content?: WAMessage['message']): WAMessage {
  const { remoteJid = JID, id = 'MSG_1', fromMe = false, remoteJidAlt, participantAlt, text, pushName } = o;
  const key = {
    remoteJid,
    id,
    fromMe,
    ...(remoteJidAlt && { remoteJidAlt }),
    ...(participantAlt && { participantAlt }),
  };
  return {
    key: key as WAMessage['key'],
    message: content ?? { conversation: (text as string | undefined) ?? 'Olá, gostaria de remarcar.' },
    messageTimestamp: TS,
    pushName: (pushName as string | undefined) ?? 'Maria Silva',
  };
}

function setup(
  o: {
    reminderIds?: string[];
    reminderLookup?: ReminderLookup;
    batchSize?: number;
    backendUrl?: string;
    respond?: (call: number) => Response;
  } = {},
) {
  const requests: Array<{ url: string; init: RequestInit; messages: IngestMessage[] }> = [];
  const fetchFn: FetchFn = async (url, init) => {
    const body = JSON.parse(typeof init.body === 'string' ? init.body : '') as { messages: IngestMessage[] };
    requests.push({ url, init, messages: body.messages });
    return o.respond ? o.respond(requests.length) : new Response(null, { status: 200 });
  };
  const set = new Set(o.reminderIds ?? []);
  const reminderLookup = o.reminderLookup ?? {
    findReminderMessageIds: async (ids: string[]) => new Set(ids.filter((id) => set.has(id))),
  };
  const { backendUrl = BACKEND, batchSize } = o;
  return {
    requests,
    forwarder: new HttpMessageForwarder({ backendUrl, serviceToken: TOKEN, reminderLookup, batchSize, fetchFn }),
  };
}

describe('isOneToOneJid and phoneFromJid', () => {
  it('allows only 1:1 JIDs and extracts E.164 phones from phone JIDs', () => {
    expect([JID, '5511900000001:4@s.whatsapp.net', '111222333444555@lid'].every(isOneToOneJid)).toBe(true);
    expect(
      ['120363000000000000@g.us', 'status@broadcast', '120@newsletter', '@s.whatsapp.net'].some(isOneToOneJid),
    ).toBe(false);
    expect(phoneFromJid('5511900000001:12@s.whatsapp.net')).toBe('+5511900000001');
    expect(phoneFromJid('5511900000002@c.us')).toBe('+5511900000002');
    expect(['111222333444555@lid', '123@s.whatsapp.net'].map(phoneFromJid)).toEqual([null, null]);
  });
});

describe('HttpMessageForwarder', () => {
  it('filters 1:1 chats, unwraps ephemeral messages, warns on http, and sends live POST', async () => {
    const warnSpy = vi.spyOn(logger, 'warn');
    const { forwarder, requests } = setup({ backendUrl: 'http://backend.internal:8000/' });
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('non-HTTPS'));
    warnSpy.mockRestore();

    const ephemeral = msg(
      { id: 'EPH_1', pushName: 'Carla' },
      { ephemeralMessage: { message: { conversation: 'Confirmo amanhã!' } } },
    );
    const sent = await forwarder.forward(
      [
        msg({ remoteJid: '120363000000000000@g.us', id: 'GRP_1' }),
        msg({ remoteJid: 'status@broadcast', id: 'ST_1' }),
        msg({ remoteJid: '120363000000000000@newsletter', id: 'NL_1' }),
        msg({ id: null }),
        msg({ remoteJid: null }),
        msg({ remoteJid: '5511900000001:3@s.whatsapp.net', id: 'MSG_123', text: 'Bom dia!', pushName: 'Ana' }),
        ephemeral,
      ],
      'live',
    );
    expect(sent).toBe(2);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('http://backend.internal:8000/internal/messages/ingest/');
    expect(requests[0].init.headers).toMatchObject({ authorization: `Bearer ${TOKEN}` });
    expect(requests[0].messages).toEqual([
      {
        remoteJid: '5511900000001:3@s.whatsapp.net',
        phone: '+5511900000001',
        externalId: 'MSG_123',
        fromMe: false,
        pushName: 'Ana',
        type: 'conversation',
        text: 'Bom dia!',
        timestamp: '2026-12-06T12:00:00.000Z',
        source: 'live',
        isReminder: false,
      },
      expect.objectContaining({ externalId: 'EPH_1', type: 'conversation', text: 'Confirmo amanhã!', source: 'live' }),
    ]);
  });

  it('forwards live images with type imageMessage and the caption as text', async () => {
    const { forwarder, requests } = setup();
    const image = msg({ id: 'IMG_1' }, { imageMessage: { caption: 'Minha carteirinha', mimetype: 'image/jpeg' } });
    expect(await forwarder.forward([image], 'live')).toBe(1);
    expect(requests[0].messages).toEqual([
      expect.objectContaining({ externalId: 'IMG_1', type: 'imageMessage', text: 'Minha carteirinha', source: 'live' }),
    ]);
  });

  it('resolves @lid via contacts, chats, remoteJidAlt, incoming participantAlt, and falls back to null', async () => {
    const { forwarder, requests } = setup();
    forwarder.recordContacts([
      { id: '5511900000002@s.whatsapp.net', lid: '222000000000002@lid' },
      { id: '777000000000007@lid', phoneNumber: '5511900000007@s.whatsapp.net' },
    ]);
    forwarder.recordChats([{ id: '666000000000006@lid', pnJid: '5511900000006@s.whatsapp.net' }]);
    await forwarder.forward(
      [
        msg({ remoteJid: '222000000000002:0@lid', id: 'L1' }),
        msg({ remoteJid: '666000000000006@lid', id: 'L5' }),
        msg({ remoteJid: '777000000000007@lid', id: 'L6' }),
        msg({ remoteJid: '333000000000003@lid', id: 'L2', remoteJidAlt: '5511900000003@s.whatsapp.net' }),
        msg({ remoteJid: '444000000000004@lid', id: 'L3', participantAlt: '5511900000004@s.whatsapp.net' }),
        msg({
          remoteJid: '555000000000005@lid',
          id: 'L4',
          fromMe: true,
          participantAlt: '5511999990000@s.whatsapp.net',
        }),
      ],
      'live',
    );
    expect(requests[0].messages.map((m) => [m.externalId, m.phone])).toEqual([
      ['L1', '+5511900000002'],
      ['L5', '+5511900000006'],
      ['L6', '+5511900000007'],
      ['L2', '+5511900000003'],
      ['L3', '+5511900000004'],
      ['L4', null],
    ]);
  });

  it('flags automated Reminders and leaves manual replies and incoming messages unflagged', async () => {
    const { forwarder, requests } = setup({ reminderIds: ['REM_1'] });
    await forwarder.forward(
      [
        msg({ id: 'REM_1', fromMe: true, text: 'Lembrete de consulta' }),
        msg({ id: 'REPLY_1', fromMe: true, text: 'Pode vir às 15h!' }),
        msg({ id: 'REM_1', fromMe: false, text: 'Combinado' }),
      ],
      'live',
    );
    expect(requests[0].messages.map((m) => [m.externalId, m.fromMe, m.isReminder])).toEqual([
      ['REM_1', true, true],
      ['REPLY_1', true, false],
      ['REM_1', false, false],
    ]);
  });

  it('flags pre-registered Reminder messageIds even before ledger.finish commits', async () => {
    const findReminderMessageIds = vi.fn<(ids: string[]) => Promise<Set<string>>>(async () => new Set<string>());
    const { forwarder, requests } = setup({ reminderLookup: { findReminderMessageIds } });
    forwarder.registerReminderMessageId('PRE_REM_1');
    await forwarder.forward(
      [
        msg({ id: 'PRE_REM_1', fromMe: true, text: 'Lembrete automático' }),
        msg({ id: 'MANUAL_1', fromMe: true, text: 'Resposta manual' }),
        msg({ id: 'PRE_REM_1', fromMe: false, text: 'Recebida' }),
      ],
      'live',
    );
    expect(findReminderMessageIds).toHaveBeenCalledWith(['MANUAL_1']);
    expect(requests[0].messages.map((m) => [m.externalId, m.fromMe, m.isReminder])).toEqual([
      ['PRE_REM_1', true, true],
      ['MANUAL_1', true, false],
      ['PRE_REM_1', false, false],
    ]);
  });

  it('chunks history batches, preserves source=history, survives errors, and never logs message text', async () => {
    const { forwarder, requests } = setup({
      batchSize: 2,
      respond: (call) => {
        if (call === 2) return new Response('err', { status: 500 });
        if (call === 3) throw new Error('network down');
        return new Response(null, { status: 200 });
      },
    });
    const spies = [vi.spyOn(logger, 'info'), vi.spyOn(logger, 'warn'), vi.spyOn(logger, 'error')];
    const batch = Array.from({ length: 5 }, (_, i) =>
      msg({ id: `H_${i}`, text: 'Texto sensível do paciente', pushName: 'João Paciente' }),
    );
    expect(await forwarder.forward(batch, 'history')).toBe(2);
    expect(requests.map((r) => r.messages.length)).toEqual([2, 2, 1]);
    expect(requests.flatMap((r) => r.messages).every((m) => m.source === 'history')).toBe(true);
    const logs = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    expect(logs).not.toContain('Texto sensível do paciente');
    expect(logs).not.toContain('João Paciente');
    spies.forEach((s) => s.mockRestore());
  });

  it.each([
    [200, 1],
    [500, 0],
  ])('cancels an unused HTTP %s response body', async (status, forwarded) => {
    const cancel = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('response stream aborted'));
    const response = new Response(new ReadableStream({ cancel }), { status });
    const { forwarder } = setup({ respond: () => response });

    expect(await forwarder.forward([msg()], 'live')).toBe(forwarded);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('chunks reminder lookups and forwards only incoming messages from a chunk whose lookup fails', async () => {
    const calls: string[][] = [];
    const { forwarder, requests } = setup({
      batchSize: 2,
      reminderLookup: {
        findReminderMessageIds: async (ids) => {
          calls.push(ids);
          if (calls.length === 1) throw new Error('db down');
          return new Set(['OUT_3']);
        },
      },
    });
    const batch = [msg({ id: 'OUT_1', fromMe: true }), msg({ id: 'IN_1' }), msg({ id: 'OUT_3', fromMe: true })];
    expect(await forwarder.forward(batch, 'history')).toBe(2);
    expect(calls).toEqual([['OUT_1'], ['OUT_3']]);
    expect(requests.map((r) => r.messages.map((m) => [m.externalId, m.isReminder]))).toEqual([
      [['IN_1', false]],
      [['OUT_3', true]],
    ]);
  });
});

describe('SendLedger.findReminderMessageIds and loadSettings', () => {
  const originalEnv = { ...process.env };
  afterAll(() => {
    process.env = originalEnv;
  });

  it('queries OutgoingMessage with the reminder- prefix', async () => {
    const findMany = vi.fn<(...a: unknown[]) => Promise<Array<{ messageId: string | null }>>>(async () => [
      { messageId: 'WA_REM_1' },
      { messageId: null },
    ]);
    const ledger = new SendLedger({ outgoingMessage: { findMany } } as unknown as PrismaClient);
    expect([...(await ledger.findReminderMessageIds([]))]).toEqual([]);
    expect([...(await ledger.findReminderMessageIds(['WA_REM_1', 'WA_REPLY_1']))]).toEqual(['WA_REM_1']);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith({
      where: { messageId: { in: ['WA_REM_1', 'WA_REPLY_1'] }, reference: { startsWith: 'reminder-' } },
      select: { messageId: true },
    });
  });

  it('parses optional backendUrl, serviceToken, and syncFullHistory', () => {
    process.env = {
      MESSAGING_TOKEN: 't',
      BACKEND_URL: ' http://b:8000/// ',
      SERVICE_TOKEN: ' s ',
      SYNC_FULL_HISTORY: 'true',
    };
    expect(loadSettings()).toMatchObject({ backendUrl: 'http://b:8000', serviceToken: 's', syncFullHistory: true });
    process.env = { MESSAGING_TOKEN: 't' };
    expect(loadSettings()).toMatchObject({ backendUrl: null, serviceToken: null, syncFullHistory: false });
  });
});
