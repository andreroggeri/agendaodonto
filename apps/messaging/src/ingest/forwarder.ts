import { WAMessage, normalizeMessageContent } from '@whiskeysockets/baileys';
import { normalizePhone } from '../http/phone';
import logger from '../logging';
import { ExtractedMessage, MessageSource, extractMessage } from '../store/message-store';

const DEFAULT_BATCH_SIZE = 200;
const DEFAULT_TIMEOUT_MS = 30_000;

export interface IngestMessage {
  remoteJid: string;
  phone: string | null;
  externalId: string;
  fromMe: boolean;
  pushName: string | null;
  type: string | null;
  text: string | null;
  timestamp: string;
  source: MessageSource;
  isReminder: boolean;
}

export interface MessageForwarder {
  forward: (messages: WAMessage[], source: MessageSource) => Promise<number>;
}

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

interface ForwarderOptions {
  backendUrl: string;
  serviceToken: string;
  batchSize?: number;
  timeoutMs?: number;
  fetchFn?: FetchFn;
}

/** True for 1:1 chats (`@s.whatsapp.net` or `@lid`), false for groups, broadcasts and newsletters. */
export function isOneToOneJid(jid: string): boolean {
  const at = jid.indexOf('@');
  return at > 0 && (jid.slice(at) === '@s.whatsapp.net' || jid.slice(at) === '@lid');
}

/** Extracts an E.164 phone (`+<digits>`) from a phone-based WhatsApp JID (`@s.whatsapp.net` or `@c.us`). */
export function phoneFromJid(jid: string): string | null {
  const at = jid.indexOf('@');
  if (at <= 0) return null;
  const domain = jid.slice(at);
  if (domain !== '@s.whatsapp.net' && domain !== '@c.us') return null;
  const digits = normalizePhone(`+${jid.slice(0, at).split(':')[0]}`);
  return digits ? `+${digits}` : null;
}

/** Normalizes 1:1 WhatsApp messages and pushes them in chunks to Django's internal ingest endpoint. */
export class HttpMessageForwarder implements MessageForwarder {
  private readonly endpoint: string;

  constructor(private readonly options: ForwarderOptions) {
    const baseUrl = options.backendUrl.replace(/\/+$/, '');
    if (!baseUrl.startsWith('https://')) {
      logger.warn('BACKEND_URL uses non-HTTPS transport; relying on cluster NetworkPolicy isolation');
    }
    this.endpoint = `${baseUrl}/internal/messages/ingest/`;
  }

  forward = async (messages: WAMessage[], source: MessageSource): Promise<number> => {
    const extracted = messages
      .map((m) => extractMessage({ ...m, message: normalizeMessageContent(m.message) }))
      .filter((m): m is ExtractedMessage => m !== null && isOneToOneJid(m.remoteJid));
    if (extracted.length === 0) return 0;

    const batchSize = this.options.batchSize ?? DEFAULT_BATCH_SIZE;
    let forwarded = 0;
    for (let i = 0; i < extracted.length; i += batchSize) {
      const slice = extracted.slice(i, i + batchSize);
      const chunk: IngestMessage[] = slice.map((m) => ({
        remoteJid: m.remoteJid,
        phone: phoneFromJid(m.remoteJid),
        externalId: m.id,
        fromMe: m.fromMe,
        pushName: m.pushName,
        type: m.type,
        text: m.text,
        timestamp: m.timestamp.toISOString(),
        source,
        isReminder: false,
      }));
      if (await this.postChunk(chunk, source)) forwarded += chunk.length;
    }
    if (forwarded > 0) logger.info('Forwarded messages', { source, forwarded, total: extracted.length });
    return forwarded;
  };

  private async postChunk(chunk: IngestMessage[], source: MessageSource): Promise<boolean> {
    const fetchFn = this.options.fetchFn ?? fetch;
    try {
      const response = await fetchFn(this.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.options.serviceToken}` },
        body: JSON.stringify({ messages: chunk }),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
      // The HTTP status determines delivery even if the response stream was already aborted.
      await response.body?.cancel().catch(() => undefined);
      if (!response.ok) {
        logger.warn('Failed to forward message chunk', { source, count: chunk.length, status: response.status });
        return false;
      }
      return true;
    } catch (err) {
      logger.error('Failed to forward message chunk', { source, count: chunk.length, error: String(err) });
      return false;
    }
  }
}
