import { createPrismaClient } from '../src/database';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/http/app';
import { MessageKey, MessageStore, StoredMessageRecord } from '../src/store/message-store';
import { SendLedger } from '../src/store/send-ledger';
import { FakeWhatsApp } from './fake-whatsapp';

class FakeMessageStore implements MessageStore {
  rows = new Map<string, StoredMessageRecord>();
  findError: Error | null = null;

  put(key: MessageKey, record: StoredMessageRecord): void {
    this.rows.set(`${key.remoteJid}|${key.id}|${key.fromMe}`, record);
  }

  save = async () => 0;

  findByKey = async (key: MessageKey): Promise<StoredMessageRecord | null> => {
    if (this.findError) throw this.findError;
    return this.rows.get(`${key.remoteJid}|${key.id}|${key.fromMe}`) ?? null;
  };
}

const TOKEN = 'test-token';
// Obviously fake numbers.
const PHONE = '+55 11 90000-0000';
const PHONE_DIGITS = '5511900000000';
// WhatsApp may return a different JID than the digits sent (e.g. Brazilian 9th digit dropped).
const JID = '551190000000@s.whatsapp.net';

const hasDb = Boolean(process.env.DATABASE_URL);
const db = createPrismaClient();
const REF_PREFIX = 'test-http-';
let refCounter = 0;
let reference: string;

let whatsapp: FakeWhatsApp;
let store: FakeMessageStore;
let app: ReturnType<typeof buildApp>;

async function callRaw(path: string, body: string, token: string | null) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  const res = await app.request(path, { method: 'POST', headers, body });
  return { status: res.status, body: await res.json() };
}

async function call(method: string, path: string, opts: { token?: string | null; body?: unknown } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const token = opts.token === undefined ? TOKEN : opts.token;
  if (token !== null) headers.authorization = `Bearer ${token}`;
  const res = await app.request(path, {
    method,
    headers,
    body: opts.body === undefined || method === 'GET' ? undefined : JSON.stringify(opts.body),
  });
  return { status: res.status, body: await res.json() };
}

beforeEach(async () => {
  whatsapp = new FakeWhatsApp();
  whatsapp.accounts.set(PHONE_DIGITS, JID);
  store = new FakeMessageStore();
  reference = `${REF_PREFIX}${++refCounter}`;
  app = buildApp({
    whatsapp,
    ledger: new SendLedger(db),
    store,
    token: TOKEN,
    sendTimeoutMs: 100,
    mediaTimeoutMs: 100,
  });
});

afterAll(async () => {
  if (hasDb) await db.outgoingMessage.deleteMany({ where: { reference: { startsWith: REF_PREFIX } } });
  await db.$disconnect();
});

async function send(body: Record<string, unknown> = {}) {
  return await call('POST', '/messages', { body: { phone: PHONE, message: 'Olá', reference, ...body } });
}

/** Waits until the background attempt has recorded its result. */
async function waitForStatus(ref: string, status: string) {
  for (let i = 0; i < 50; i++) {
    const row = await db.outgoingMessage.findUnique({ where: { reference: ref } });
    if (row?.status === status) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`reference ${ref} never reached ${status}`);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('auth', () => {
  const routes: Array<[string, string]> = [
    ['POST', '/messages'],
    ['POST', '/messages/audio'],
    ['POST', '/messages/image'],
    ['GET', '/session/status'],
    ['GET', '/session/qr'],
    ['POST', '/session/logout'],
  ];

  it.each(routes)('%s %s without token returns 401', async (method, path) => {
    const res = await call(method, path, { token: null, body: { phone: PHONE, message: 'hi' } });
    expect(res).toEqual({ status: 401, body: { error: 'unauthorized' } });
  });

  it.each(routes)('%s %s with wrong token returns 401', async (method, path) => {
    const res = await call(method, path, { token: 'wrong', body: { phone: PHONE, message: 'hi' } });
    expect(res.status).toBe(401);
  });

  it('does not send when the token is wrong', async () => {
    await call('POST', '/messages', { token: 'wrong', body: { phone: PHONE, message: 'hi' } });
    expect(whatsapp.sent).toEqual([]);
  });

  it('checks the token before parsing the body', async () => {
    const res = await callRaw('/messages', '{not json', null);
    expect(res).toEqual({ status: 401, body: { error: 'unauthorized' } });
  });

  it('health needs no token', async () => {
    const res = await call('GET', '/health', { token: null });
    expect(res).toEqual({ status: 200, body: { ok: true } });
  });
});

describe('POST /messages validation', () => {
  it('returns JSON 400 for malformed JSON', async () => {
    const res = await callRaw('/messages', '{not json', TOKEN);
    expect(res).toEqual({ status: 400, body: { error: 'invalid_request', detail: 'body is not valid JSON' } });
  });

  it('returns JSON 400 when the body is not sent as JSON', async () => {
    const res = await app.request('/messages', {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'text/plain' },
      body: JSON.stringify({ phone: PHONE, message: 'Olá', reference }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_request');
    expect(whatsapp.sent).toEqual([]);
  });

  it.each([
    [{ phone: undefined }],
    [{ message: undefined }],
    [{ phone: 'abc' }],
    [{ phone: '123' }],
    [{ phone: '11 90000-0000' }],
    [{ phone: '5511900000000' }],
    [{ message: '   ' }],
    [{ phone: 5511900000000 }],
    [{ reference: undefined }],
    [{ reference: '' }],
    [{ reference: '   ' }],
    [{ reference: 42 }],
    [{ reference: 'x'.repeat(101) }],
  ])('rejects %j with 400', async (override) => {
    const res = await send(override);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
    expect(whatsapp.sent).toEqual([]);
  });
});

describe.skipIf(!hasDb)('POST /messages (needs DATABASE_URL)', () => {
  it('sends to the JID WhatsApp returns', async () => {
    const res = await send();
    expect(res).toEqual({ status: 200, body: { status: 'sent', messageId: 'FAKE-1' } });
    expect(whatsapp.sent).toEqual([{ jid: JID, text: 'Olá' }]);
  });

  it('returns no_whatsapp when the number is not on WhatsApp', async () => {
    const res = await send({ phone: '+5511900000001' });
    expect(res).toEqual({ status: 422, body: { status: 'no_whatsapp' } });
    expect(whatsapp.sent).toEqual([]);
  });

  it('returns failed when sending throws', async () => {
    whatsapp.sendError = new Error('boom');
    const res = await send();
    expect(res).toEqual({ status: 502, body: { status: 'failed', reason: 'send_error' } });
  });

  it('returns failed when the lookup throws', async () => {
    whatsapp.lookup = async () => {
      throw new Error('timeout');
    };
    const res = await send();
    expect(res).toEqual({ status: 502, body: { status: 'failed', reason: 'send_error' } });
  });

  it('returns failed when the session is not connected', async () => {
    whatsapp.sessionStatus = { state: 'qr', phone: null };
    const res = await send();
    expect(res).toEqual({ status: 503, body: { status: 'failed', reason: 'not_connected' } });
    expect(whatsapp.sent).toEqual([]);
  });

  it('returns failed/timeout when WhatsApp does not answer in time', async () => {
    whatsapp.sendText = async () => await new Promise<string>(() => {});
    const res = await send();
    expect(res).toEqual({ status: 504, body: { status: 'failed', reason: 'timeout' } });
  });
});

describe.skipIf(!hasDb)('same reference twice (needs DATABASE_URL)', () => {
  it('returns the stored result and does not send again after sent', async () => {
    expect(await send()).toEqual({ status: 200, body: { status: 'sent', messageId: 'FAKE-1' } });
    expect(await send()).toEqual({ status: 200, body: { status: 'sent', messageId: 'FAKE-1' } });
    expect(whatsapp.sent).toHaveLength(1);
  });

  it('returns the stored no_whatsapp with the same status code', async () => {
    const phone = '+5511900000001';
    expect((await send({ phone })).status).toBe(422);
    whatsapp.accounts.set('5511900000001', '5511900000001@s.whatsapp.net');
    expect(await send({ phone })).toEqual({ status: 422, body: { status: 'no_whatsapp' } });
    expect(whatsapp.sent).toEqual([]);
  });

  it('returns 409 while the first attempt is still in progress', async () => {
    const pending = deferred<string>();
    whatsapp.sendText = async () => await pending.promise;
    const first = send();
    await waitForStatus(reference, 'in_progress');
    expect(await send()).toEqual({ status: 409, body: { status: 'in_progress' } });
    pending.resolve('FAKE-SLOW');
    expect(await first).toEqual({ status: 200, body: { status: 'sent', messageId: 'FAKE-SLOW' } });
  });

  it('retries after a failure before sending (send_error, not_connected)', async () => {
    whatsapp.sendError = new Error('boom');
    expect((await send()).status).toBe(502);
    whatsapp.sendError = null;
    whatsapp.sessionStatus = { state: 'connecting', phone: null };
    expect((await send()).status).toBe(503);
    whatsapp.sessionStatus = { state: 'connected', phone: '5500000000000' };
    expect(await send()).toEqual({ status: 200, body: { status: 'sent', messageId: 'FAKE-1' } });
    expect(await send()).toEqual({ status: 200, body: { status: 'sent', messageId: 'FAKE-1' } });
    expect(whatsapp.sent).toHaveLength(1);
  });

  it('does not retry after a timeout; records the late result', async () => {
    const pending = deferred<string>();
    let calls = 0;
    whatsapp.sendText = async () => {
      calls++;
      return await pending.promise;
    };
    expect(await send()).toEqual({ status: 504, body: { status: 'failed', reason: 'timeout' } });
    expect(await send()).toEqual({ status: 409, body: { status: 'in_progress' } });
    pending.resolve('FAKE-LATE');
    await waitForStatus(reference, 'sent');
    expect(await send()).toEqual({ status: 200, body: { status: 'sent', messageId: 'FAKE-LATE' } });
    expect(calls).toBe(1);
  });

  it('keeps a timed-out attempt that later fails as timeout, not retryable', async () => {
    const pending = deferred<string>();
    let calls = 0;
    whatsapp.sendText = async () => {
      calls++;
      return await pending.promise;
    };
    expect((await send()).status).toBe(504);
    pending.reject(new Error('late failure'));
    await waitForStatus(reference, 'failed');
    expect(await send()).toEqual({ status: 504, body: { status: 'failed', reason: 'timeout' } });
    expect(calls).toBe(1);
  });

  it('gives up on a reference stuck in progress for over 10 minutes', async () => {
    await db.outgoingMessage.create({ data: { reference, phone: PHONE_DIGITS, status: 'in_progress' } });
    await db.$executeRaw`UPDATE "OutgoingMessage" SET "updatedAt" = now() - interval '11 minutes' WHERE "reference" = ${reference}`;
    expect(await send()).toEqual({ status: 504, body: { status: 'failed', reason: 'timeout' } });
    expect(await send()).toEqual({ status: 504, body: { status: 'failed', reason: 'timeout' } });
    expect(whatsapp.sent).toEqual([]);
  });

  it('keeps a recent in-progress reference at 409', async () => {
    await db.outgoingMessage.create({ data: { reference, phone: PHONE_DIGITS, status: 'in_progress' } });
    await db.$executeRaw`UPDATE "OutgoingMessage" SET "updatedAt" = now() - interval '9 minutes' WHERE "reference" = ${reference}`;
    expect(await send()).toEqual({ status: 409, body: { status: 'in_progress' } });
    expect(whatsapp.sent).toEqual([]);
  });

  it('sends once when a failed reference is retried twice at the same time', async () => {
    whatsapp.sendError = new Error('boom');
    expect((await send()).status).toBe(502);
    whatsapp.sendError = null;
    const original = whatsapp.sendText;
    whatsapp.sendText = async (jid, text) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return await original(jid, text);
    };
    const results = await Promise.all([send(), send(), send()]);
    expect(whatsapp.sent).toHaveLength(1);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409, 409]);
  });

  it('sends once when the same reference arrives twice at the same time', async () => {
    const original = whatsapp.sendText;
    whatsapp.sendText = async (jid, text) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return await original(jid, text);
    };
    const results = await Promise.all([send(), send(), send()]);
    expect(whatsapp.sent).toHaveLength(1);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409, 409]);
  });
});

describe('session endpoints', () => {
  it('returns the session status', async () => {
    const res = await call('GET', '/session/status');
    expect(res).toEqual({ status: 200, body: { state: 'connected', phone: '5500000000000' } });
  });

  it('returns the current QR code', async () => {
    whatsapp.sessionStatus = { state: 'qr', phone: null };
    whatsapp.currentQr = 'fake-qr';
    const res = await call('GET', '/session/qr');
    expect(res).toEqual({ status: 200, body: { qr: 'fake-qr' } });
  });

  it('returns null QR when there is none', async () => {
    const res = await call('GET', '/session/qr');
    expect(res).toEqual({ status: 200, body: { qr: null } });
  });

  it('logs out', async () => {
    const res = await call('POST', '/session/logout');
    expect(res).toEqual({ status: 200, body: { status: 'logged_out' } });
    expect(whatsapp.loggedOut).toBe(true);
  });
});

describe('POST /messages/audio', () => {
  const AUDIO_KEY = { remoteJid: JID, id: 'AUDIO_1', fromMe: false };
  const AUDIO_RAW = { key: AUDIO_KEY, message: { audioMessage: { mimetype: 'audio/ogg; codecs=opus' } } };
  const callAudio = (body: unknown) => call('POST', '/messages/audio', { body });

  it.each([
    [{}],
    [{ remoteJid: '  ', id: 'AUDIO_1' }],
    [{ remoteJid: JID, id: '' }],
    [{ remoteJid: JID, id: 'AUDIO_1', fromMe: 'yes' }],
  ])('rejects invalid body %j with 400', async (body) => {
    const res = await callAudio(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
    expect(whatsapp.downloadMediaCalls).toEqual([]);
  });

  it('returns 404 when the message is not in the store', async () => {
    expect(await callAudio({ remoteJid: JID, id: 'MISSING' })).toEqual({ status: 404, body: { error: 'not_found' } });
  });

  it.each([
    ['history voice notes', { source: 'history' as const, type: 'audioMessage', raw: AUDIO_RAW }, 'not_live_audio'],
    ['non-audio messages', { source: 'live' as const, type: 'conversation', raw: { key: AUDIO_KEY } }, 'not_audio'],
  ])('returns 422 and never downloads %s', async (_label, record, error) => {
    store.put(AUDIO_KEY, record);
    const res = await callAudio({ remoteJid: JID, id: 'AUDIO_1' });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe(error);
    expect(whatsapp.downloadMediaCalls).toEqual([]);
  });

  it('returns 503 when WhatsApp is not connected', async () => {
    store.put(AUDIO_KEY, { source: 'live', type: 'audioMessage', raw: AUDIO_RAW });
    whatsapp.sessionStatus = { state: 'qr', phone: null };
    expect(await callAudio({ remoteJid: JID, id: 'AUDIO_1' })).toEqual({
      status: 503,
      body: { error: 'not_connected' },
    });
    expect(whatsapp.downloadMediaCalls).toEqual([]);
  });

  it('streams raw audio bytes with Content-Type and supports default and explicit fromMe', async () => {
    const payload = Buffer.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]);
    const outgoingKey = { remoteJid: JID, id: 'AUDIO_OUT', fromMe: true };
    store.put(AUDIO_KEY, { source: 'live', type: 'audioMessage', raw: AUDIO_RAW });
    store.put(outgoingKey, { source: 'live', type: 'audioMessage', raw: AUDIO_RAW });
    whatsapp.mediaResponse = { buffer: payload, mimetype: 'audio/ogg; codecs=opus' };
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` };

    const res = await app.request('/messages/audio', {
      method: 'POST',
      headers,
      body: JSON.stringify({ remoteJid: JID, id: 'AUDIO_1' }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('audio/ogg; codecs=opus');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(payload);
    expect(whatsapp.downloadMediaCalls).toEqual([{ raw: AUDIO_RAW, type: 'audioMessage' }]);

    const outRes = await app.request('/messages/audio', { method: 'POST', headers, body: JSON.stringify(outgoingKey) });
    expect(outRes.status).toBe(200);
  });

  it('still downloads view-once voice notes', async () => {
    const viewOnceRaw = { key: AUDIO_KEY, message: { viewOnceMessageV2: { message: AUDIO_RAW.message } } };
    store.put(AUDIO_KEY, { source: 'live', type: 'audioMessage', raw: viewOnceRaw });
    const res = await app.request('/messages/audio', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(AUDIO_KEY),
    });
    expect(res.status).toBe(200);
    expect(whatsapp.downloadMediaCalls).toEqual([{ raw: viewOnceRaw, type: 'audioMessage' }]);
  });

  it('returns 500 on store error, 502 on download error, and 504 on timeout', async () => {
    store.findError = new Error('db down');
    expect(await callAudio({ remoteJid: JID, id: 'AUDIO_1' })).toEqual({
      status: 500,
      body: { error: 'store_unavailable' },
    });
    store.findError = null;

    store.put(AUDIO_KEY, { source: 'live', type: 'audioMessage', raw: AUDIO_RAW });
    whatsapp.mediaError = new Error('media expired');
    expect(await callAudio({ remoteJid: JID, id: 'AUDIO_1' })).toEqual({
      status: 502,
      body: { error: 'download_failed' },
    });
    whatsapp.mediaError = null;

    const pending = deferred<{ buffer: Buffer; mimetype: string }>();
    let signal: AbortSignal | undefined;
    whatsapp.downloadMedia = async (_raw, _type, s) => {
      signal = s;
      return await pending.promise;
    };
    expect(await callAudio({ remoteJid: JID, id: 'AUDIO_1' })).toEqual({ status: 504, body: { error: 'timeout' } });
    expect(signal?.aborted).toBe(true);
    pending.reject(new Error('late rejection after timeout'));
  });
});

describe('POST /messages/image', () => {
  const IMAGE_KEY = { remoteJid: JID, id: 'IMAGE_1', fromMe: false };
  const IMAGE_RAW = { key: IMAGE_KEY, message: { imageMessage: { mimetype: 'image/jpeg', caption: 'carteirinha' } } };
  const callImage = (body: unknown) => call('POST', '/messages/image', { body });
  const live = (type: string, raw: unknown) => ({ source: 'live' as const, type, raw });

  it('rejects an invalid body with 400', async () => {
    expect((await callImage({ remoteJid: JID })).status).toBe(400);
  });

  it.each([
    ['history images', { ...live('imageMessage', IMAGE_RAW), source: 'history' as const }, 'not_live_image'],
    ['stickers', live('stickerMessage', { key: IMAGE_KEY }), 'not_image'],
    ['documents', live('documentMessage', { key: IMAGE_KEY }), 'not_image'],
    ['voice notes', live('audioMessage', { key: IMAGE_KEY }), 'not_image'],
    [
      'view-once images (envelope)',
      live('imageMessage', { message: { viewOnceMessageV2: { message: { imageMessage: {} } } } }),
      'view_once',
    ],
    [
      'view-once images (flag, in a disappearing chat)',
      live('imageMessage', { message: { ephemeralMessage: { message: { imageMessage: { viewOnce: true } } } } }),
      'view_once',
    ],
    [
      'view-once images (flag, in a document with caption)',
      live('imageMessage', {
        message: { documentWithCaptionMessage: { message: { imageMessage: { viewOnce: true } } } },
      }),
      'view_once',
    ],
    [
      'view-once images (flag, after five unwraps)',
      live('imageMessage', {
        message: [
          'ephemeralMessage',
          'editedMessage',
          'documentWithCaptionMessage',
          'ephemeralMessage',
          'editedMessage',
        ].reduceRight<object>((inner, w) => ({ [w]: { message: inner } }), { imageMessage: { viewOnce: true } }),
      }),
      'view_once',
    ],
  ])('returns 422 and never downloads %s', async (_label, record, error) => {
    store.put(IMAGE_KEY, record);
    const res = await callImage(IMAGE_KEY);
    expect(res.status).toBe(422);
    expect(res.body.error).toBe(error);
    expect(whatsapp.downloadMediaCalls).toEqual([]);
  });

  it('returns raw image bytes with the WhatsApp mimetype', async () => {
    const payload = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    store.put(IMAGE_KEY, live('imageMessage', IMAGE_RAW));
    whatsapp.mediaResponse = { buffer: payload, mimetype: 'image/jpeg' };
    const res = await app.request('/messages/image', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ remoteJid: JID, id: 'IMAGE_1' }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(payload);
    expect(whatsapp.downloadMediaCalls).toEqual([{ raw: IMAGE_RAW, type: 'imageMessage' }]);
  });

  it('returns 502 when WhatsApp fails to download', async () => {
    store.put(IMAGE_KEY, live('imageMessage', IMAGE_RAW));
    whatsapp.mediaError = new Error('media expired');
    expect(await callImage(IMAGE_KEY)).toEqual({ status: 502, body: { error: 'download_failed' } });
  });
});

describe('POST /messages reminder flagging', () => {
  it('passes isReminder: true only for reminder- references', async () => {
    const stubLedger = {
      claim: async () => ({ claimed: true as const }),
      finish: async () => undefined,
    } as unknown as SendLedger;
    const localApp = buildApp({ whatsapp, ledger: stubLedger, store, token: TOKEN });
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` };
    await localApp.request('/messages', {
      method: 'POST',
      headers,
      body: JSON.stringify({ phone: PHONE, message: 'Lembrete', reference: 'reminder-42' }),
    });
    await localApp.request('/messages', {
      method: 'POST',
      headers,
      body: JSON.stringify({ phone: PHONE, message: 'Manual', reference: 'manual-1' }),
    });
    expect(whatsapp.sent).toEqual([
      { jid: JID, text: 'Lembrete', isReminder: true },
      { jid: JID, text: 'Manual' },
    ]);
  });
});

describe('GET /openapi.json', () => {
  it('serves the spec without a token', async () => {
    const res = await call('GET', '/openapi.json', { token: null });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.paths).sort()).toEqual([
      '/health',
      '/messages',
      '/messages/audio',
      '/messages/image',
      '/session/logout',
      '/session/qr',
      '/session/status',
    ]);
  });
});
