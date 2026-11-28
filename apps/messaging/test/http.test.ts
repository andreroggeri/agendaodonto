import { AddressInfo } from 'net';
import { Server } from 'http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/http/app';
import { FakeWhatsApp } from './fake-whatsapp';

const TOKEN = 'test-token';
// Obviously fake numbers.
const PHONE = '+55 11 90000-0000';
const PHONE_DIGITS = '5511900000000';
// WhatsApp may return a different JID than the digits sent (e.g. Brazilian 9th digit dropped).
const JID = '551190000000@s.whatsapp.net';

let whatsapp: FakeWhatsApp;
let server: Server;
let baseUrl: string;

async function callRaw(path: string, body: string, token: string | null) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, { method: 'POST', headers, body });
  return { status: res.status, body: await res.json() };
}

async function call(method: string, path: string, opts: { token?: string | null; body?: unknown } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const token = opts.token === undefined ? TOKEN : opts.token;
  if (token !== null) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: opts.body === undefined || method === 'GET' ? undefined : JSON.stringify(opts.body),
  });
  return { status: res.status, body: await res.json() };
}

beforeEach(async () => {
  whatsapp = new FakeWhatsApp();
  whatsapp.accounts.set(PHONE_DIGITS, JID);
  server = buildApp({ whatsapp, token: TOKEN, sendTimeoutMs: 100 }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('auth', () => {
  const routes: Array<[string, string]> = [
    ['POST', '/messages'],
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

describe('POST /messages', () => {
  it('returns JSON 400 for malformed JSON', async () => {
    const res = await callRaw('/messages', '{not json', TOKEN);
    expect(res).toEqual({ status: 400, body: { error: 'invalid_request', detail: 'body is not valid JSON' } });
  });

  it('returns failed/timeout when WhatsApp does not answer in time', async () => {
    whatsapp.sendText = async () => await new Promise<string>(() => {});
    const res = await call('POST', '/messages', { body: { phone: PHONE, message: 'Olá' } });
    expect(res).toEqual({ status: 504, body: { status: 'failed', reason: 'timeout' } });
  });

  it('sends to the JID WhatsApp returns', async () => {
    const res = await call('POST', '/messages', { body: { phone: PHONE, message: 'Olá' } });
    expect(res).toEqual({ status: 200, body: { status: 'sent', messageId: 'FAKE-1' } });
    expect(whatsapp.sent).toEqual([{ jid: JID, text: 'Olá' }]);
  });

  it('returns no_whatsapp when the number is not on WhatsApp', async () => {
    const res = await call('POST', '/messages', { body: { phone: '+5511900000001', message: 'Olá' } });
    expect(res).toEqual({ status: 422, body: { status: 'no_whatsapp' } });
    expect(whatsapp.sent).toEqual([]);
  });

  it('returns failed when sending throws', async () => {
    whatsapp.sendError = new Error('boom');
    const res = await call('POST', '/messages', { body: { phone: PHONE, message: 'Olá' } });
    expect(res).toEqual({ status: 502, body: { status: 'failed', reason: 'send_error' } });
  });

  it('returns failed when the lookup throws', async () => {
    whatsapp.lookup = async () => {
      throw new Error('timeout');
    };
    const res = await call('POST', '/messages', { body: { phone: PHONE, message: 'Olá' } });
    expect(res).toEqual({ status: 502, body: { status: 'failed', reason: 'send_error' } });
  });

  it('returns failed when the session is not connected', async () => {
    whatsapp.sessionStatus = { state: 'qr', phone: null };
    const res = await call('POST', '/messages', { body: { phone: PHONE, message: 'Olá' } });
    expect(res).toEqual({ status: 503, body: { status: 'failed', reason: 'not_connected' } });
    expect(whatsapp.sent).toEqual([]);
  });

  it.each([
    [{ message: 'Olá' }],
    [{ phone: PHONE }],
    [{ phone: 'abc', message: 'Olá' }],
    [{ phone: '123', message: 'Olá' }],
    [{ phone: '11 90000-0000', message: 'Olá' }],
    [{ phone: '5511900000000', message: 'Olá' }],
    [{ phone: PHONE, message: '   ' }],
    [{ phone: 5511900000000, message: 'Olá' }],
  ])('rejects invalid body %j with 400', async (body) => {
    const res = await call('POST', '/messages', { body });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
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
