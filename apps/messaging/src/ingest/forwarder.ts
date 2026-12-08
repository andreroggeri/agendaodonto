import { Chat, Contact, WAMessage, normalizeMessageContent } from '@whiskeysockets/baileys';
import { normalizePhone } from '../http/phone';
import logger from '../logging';
import { ExtractedMessage, MessageSource, extractMessage } from '../store/message-store';

const DEFAULT_BATCH_SIZE = 200;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_KNOWN_REMINDER_IDS = 1_000;

/** Forward-compatible Baileys key fields (v6 `senderPn`/`senderLid`, v7 `remoteJidAlt`). */
type ExtendedMessageKey = WAMessage['key'] & { remoteJidAlt?: string | null };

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

export interface ReminderLookup {
  findReminderMessageIds: (messageIds: string[]) => Promise<Set<string>>;
}

export interface MessageForwarder {
  forward: (messages: WAMessage[], source: MessageSource) => Promise<number>;
  recordContacts: (contacts: Partial<Contact>[]) => void;
  recordChats: (chats: Partial<Chat>[]) => void;
  recordLidMapping: (lid: string, jid: string) => void;
  registerReminderMessageId: (messageId: string) => void;
}

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

interface ForwarderOptions {
  backendUrl: string;
  serviceToken: string;
  reminderLookup: ReminderLookup;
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

const canonicalLid = (lid: string) => `${lid.split('@')[0].split(':')[0]}@lid`;

/** In-memory map from WhatsApp `@lid` identifiers to E.164 phone numbers (`+<digits>`). */
class LidPhoneMap {
  private readonly phones = new Map<string, string>();

  record(lid: string | null | undefined, jid: string | null | undefined): void {
    if (!lid?.endsWith('@lid') || !jid) return;
    const phone = phoneFromJid(jid);
    if (phone) this.phones.set(canonicalLid(lid), phone);
  }

  recordContact(contact: Partial<Contact>): void {
    const lid = contact.lid?.endsWith('@lid') ? contact.lid : contact.id?.endsWith('@lid') ? contact.id : undefined;
    const pnJid = contact.jid ?? (contact.id && !contact.id.endsWith('@lid') ? contact.id : undefined);
    this.record(lid, pnJid);
  }

  resolve(lid: string): string | null {
    return this.phones.get(canonicalLid(lid)) ?? null;
  }
}

function learnLidFromMessage(message: WAMessage, lidMap: LidPhoneMap): void {
  const key = message.key as ExtendedMessageKey;
  const { remoteJid } = key;
  if (remoteJid?.endsWith('@lid')) {
    lidMap.record(remoteJid, key.remoteJidAlt);
    if (!key.fromMe) lidMap.record(remoteJid, key.senderPn);
  } else if (remoteJid?.endsWith('@s.whatsapp.net')) {
    lidMap.record(key.remoteJidAlt, remoteJid);
    if (!key.fromMe) lidMap.record(key.senderLid, remoteJid);
  }
}

/** Normalizes 1:1 WhatsApp messages and pushes them in chunks to Django's internal ingest endpoint. */
export class HttpMessageForwarder implements MessageForwarder {
  private readonly endpoint: string;
  private readonly lidMap = new LidPhoneMap();
  private readonly knownReminderIds = new Set<string>();

  constructor(private readonly options: ForwarderOptions) {
    const baseUrl = options.backendUrl.replace(/\/+$/, '');
    if (!baseUrl.startsWith('https://')) {
      logger.warn('BACKEND_URL uses non-HTTPS transport; relying on cluster NetworkPolicy isolation');
    }
    this.endpoint = `${baseUrl}/internal/messages/ingest/`;
  }

  recordContacts = (contacts: Partial<Contact>[]): void => contacts.forEach((c) => this.lidMap.recordContact(c));
  recordChats = (chats: Partial<Chat>[]): void =>
    chats.forEach((c) => this.lidMap.record(c.lidJid || c.id, c.pnJid || c.id));
  recordLidMapping = (lid: string, jid: string): void => this.lidMap.record(lid, jid);
  registerReminderMessageId = (messageId: string): void => {
    if (!messageId) return;
    this.knownReminderIds.add(messageId);
    if (this.knownReminderIds.size > MAX_KNOWN_REMINDER_IDS) {
      const oldest = this.knownReminderIds.values().next().value;
      if (oldest !== undefined) this.knownReminderIds.delete(oldest);
    }
  };

  forward = async (messages: WAMessage[], source: MessageSource): Promise<number> => {
    for (const message of messages) learnLidFromMessage(message, this.lidMap);
    const extracted = messages
      .map((m) => extractMessage({ ...m, message: normalizeMessageContent(m.message) }))
      .filter((m): m is ExtractedMessage => m !== null && isOneToOneJid(m.remoteJid));
    if (extracted.length === 0) return 0;

    const batchSize = this.options.batchSize ?? DEFAULT_BATCH_SIZE;
    let forwarded = 0;
    for (let i = 0; i < extracted.length; i += batchSize) {
      let slice = extracted.slice(i, i + batchSize);
      let reminderIds = await this.lookupReminders(slice, source);
      if (!reminderIds) {
        // Incoming messages need no reminder classification; hold back only the unclassified outgoing ones.
        slice = slice.filter((m) => !m.fromMe);
        reminderIds = new Set();
        if (slice.length === 0) continue;
      }
      const chunk: IngestMessage[] = slice.map((m) => ({
        remoteJid: m.remoteJid,
        phone: m.remoteJid.endsWith('@s.whatsapp.net') ? phoneFromJid(m.remoteJid) : this.lidMap.resolve(m.remoteJid),
        externalId: m.id,
        fromMe: m.fromMe,
        pushName: m.pushName,
        type: m.type,
        text: m.text,
        timestamp: m.timestamp.toISOString(),
        source,
        isReminder: m.fromMe && reminderIds.has(m.id),
      }));
      if (await this.postChunk(chunk, source)) forwarded += chunk.length;
    }
    if (forwarded > 0) logger.info('Forwarded messages', { source, forwarded, total: extracted.length });
    return forwarded;
  };

  private async lookupReminders(messages: ExtractedMessage[], source: MessageSource): Promise<Set<string> | null> {
    const fromMeIds = [...new Set(messages.filter((m) => m.fromMe).map((m) => m.id))];
    if (fromMeIds.length === 0) return new Set();
    const known = new Set(fromMeIds.filter((id) => this.knownReminderIds.has(id)));
    const remaining = fromMeIds.filter((id) => !known.has(id));
    if (remaining.length === 0) return known;
    try {
      const stored = await this.options.reminderLookup.findReminderMessageIds(remaining);
      for (const id of stored) known.add(id);
      return known;
    } catch (err) {
      logger.error('Failed to look up reminder message ids', { source, count: messages.length, error: String(err) });
      return null;
    }
  }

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
