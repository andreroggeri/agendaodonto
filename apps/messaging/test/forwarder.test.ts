import { WAMessage } from '@whiskeysockets/baileys';
import { describe, expect, it, vi } from 'vitest';
import { FetchFn, HttpMessageForwarder, IngestMessage, isOneToOneJid, phoneFromJid } from '../src/ingest/forwarder';
import logger from '../src/logging';

const BACKEND = 'https://backend.internal:8000';
const TOKEN = 'test-service-token';
const JID = '5511900000001@s.whatsapp.net';
const TS = 1_796_558_400; // 2026-12-06T12:00:00.000Z

function msg(o: Record<string, string | boolean | null> = {}, content?: WAMessage['message']): WAMessage {
  const { remoteJid = JID, id = 'MSG_1', fromMe = false, text, pushName } = o;
  return {
    key: { remoteJid, id, fromMe } as WAMessage['key'],
    message: content ?? { conversation: (text as string | undefined) ?? 'Olá, gostaria de remarcar.' },
    messageTimestamp: TS,
    pushName: (pushName as string | undefined) ?? 'Maria Silva',
  };
}

function setup(
  o: {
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
  const { backendUrl = BACKEND, batchSize } = o;
  return {
    requests,
    forwarder: new HttpMessageForwarder({ backendUrl, serviceToken: TOKEN, batchSize, fetchFn }),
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
});
