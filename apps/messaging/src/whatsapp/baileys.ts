import makeWASocket, {
  Browsers,
  ConnectionState,
  DisconnectReason,
  WAMessage,
  WASocket,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  generateMessageIDV2,
  normalizeMessageContent,
} from '@whiskeysockets/baileys';
import { PrismaClient } from '../generated/prisma/client';
import pino from 'pino';
import { MessageForwarder } from '../ingest/forwarder';
import logger from '../logging';
import { MessageSource, MessageStore } from '../store/message-store';
import { clearPostgresAuthState, usePostgresAuthState } from './pg-auth-state';
import { RetryCounterCache } from './retry-counter-cache';
import { MediaDownload, MediaType, SendTextOptions, SessionState, SessionStatus, WhatsApp } from './types';

const RECONNECT_DELAY_MS = 3_000;
const DEFAULT_MIMETYPES: Record<MediaType, string> = {
  audioMessage: 'audio/ogg; codecs=opus',
  imageMessage: 'image/jpeg',
};
/** Binary fields Baileys needs as `Buffer`s; the store keeps them as base64 strings. */
const MEDIA_BINARY_FIELDS = [
  'mediaKey',
  'fileSha256',
  'fileEncSha256',
  'waveform',
  'streamingSidecar',
  'jpegThumbnail',
  'scansSidecar',
] as const;

/** Rehydrates base64-encoded binary fields on a stored media message back into `Buffer`s for Baileys. */
export function rehydrateMediaMessage(raw: unknown, type: MediaType): WAMessage {
  if (!raw || typeof raw !== 'object') throw new Error('Stored message is not an object');
  const record = raw as Record<string, unknown>;
  const message = record.message;
  if (!message || typeof message !== 'object') throw new Error('Stored message has no message payload');
  // Disappearing-message chats wrap the content (`ephemeralMessage.message`); unwrap it first.
  const messageRecord = (normalizeMessageContent(message) ?? {}) as Record<string, unknown>;
  const media = messageRecord[type];
  if (!media || typeof media !== 'object') throw new Error(`Stored message has no ${type} payload`);

  const hydrated: Record<string, unknown> = { ...(media as Record<string, unknown>) };
  // Baileys appends directPath to its media host; anything not starting with '/' could change the host.
  const { directPath } = hydrated;
  if (directPath != null && (typeof directPath !== 'string' || !directPath.startsWith('/'))) {
    throw new Error('Stored media directPath must start with "/"');
  }
  for (const field of MEDIA_BINARY_FIELDS) {
    const value = hydrated[field];
    if (typeof value === 'string') hydrated[field] = Buffer.from(value, 'base64');
  }
  return { ...record, message: { ...messageRecord, [type]: hydrated } } as unknown as WAMessage;
}

interface Options {
  db: PrismaClient;
  store: MessageStore;
  baileysLogLevel: string;
  syncFullHistory?: boolean;
  forwarder?: MessageForwarder;
}

export class BaileysWhatsApp implements WhatsApp {
  private socket?: WASocket;
  private state: SessionState = 'connecting';
  private currentQr: string | null = null;
  private reconnectTimer?: NodeJS.Timeout;
  private readonly baileysLogger: pino.Logger;

  constructor(private readonly options: Options) {
    this.baileysLogger = pino({ level: this.options.baileysLogLevel });
  }

  async start(): Promise<void> {
    const { state, saveCreds } = await usePostgresAuthState(this.options.db);
    const { version } = await fetchLatestBaileysVersion();
    this.state = 'connecting';
    this.currentQr = null;

    const syncFullHistory = this.options.syncFullHistory ?? false;
    const socket = makeWASocket({
      version,
      auth: state,
      // Full history is off by default; when enabled (SYNC_FULL_HISTORY=true), pairing as Desktop
      // requests the full history backfill through messaging-history.set below.
      syncFullHistory,
      ...(syncFullHistory ? { browser: Browsers.macOS('Desktop') } : {}),
      markOnlineOnConnect: false,
      logger: this.baileysLogger,
      msgRetryCounterCache: new RetryCounterCache(),
    });
    this.socket = socket;

    socket.ev.process(async (events) => {
      if (events['creds.update']) await saveCreds();
      if (events['connection.update']) this.onConnectionUpdate(socket, events['connection.update']);
      if (events['contacts.upsert']) this.options.forwarder?.recordContacts(events['contacts.upsert']);
      if (events['contacts.update']) this.options.forwarder?.recordContacts(events['contacts.update']);
      if (events['lid-mapping.update']) {
        const { lid, pn } = events['lid-mapping.update'];
        this.options.forwarder?.recordLidMapping(lid, pn);
      }
      if (events['messaging-history.set']) {
        const { chats, contacts, messages, lidPnMappings } = events['messaging-history.set'];
        lidPnMappings?.forEach(({ lid, pn }) => this.options.forwarder?.recordLidMapping(lid, pn));
        this.options.forwarder?.recordContacts(contacts);
        this.options.forwarder?.recordChats(chats);
        await this.handleMessages(messages, 'history');
      }
      if (events['messages.upsert']) await this.handleMessages(events['messages.upsert'].messages, 'live');
    });
  }

  status = (): SessionStatus => {
    const me = this.socket?.authState.creds.me?.id;
    return {
      state: this.state,
      phone: this.state === 'connected' && me ? me.split(':')[0].split('@')[0] : null,
    };
  };

  qr = (): string | null => this.currentQr;

  lookup = async (phone: string): Promise<string | null> => {
    const [result] = (await this.connectedSocket().onWhatsApp(phone)) ?? [];
    return result?.exists ? result.jid : null;
  };

  sendText = async (jid: string, text: string, options?: SendTextOptions): Promise<string> => {
    const socket = this.connectedSocket();
    const messageId = options?.isReminder ? generateMessageIDV2(socket.user?.id) : undefined;
    if (messageId) this.options.forwarder?.registerReminderMessageId(messageId);
    const sent = await socket.sendMessage(jid, { text }, messageId ? { messageId } : undefined);
    if (!sent?.key.id) throw new Error('WhatsApp returned no message id');
    return sent.key.id;
  };

  downloadMedia = async (rawMessage: unknown, type: MediaType, signal?: AbortSignal): Promise<MediaDownload> => {
    const socket = this.connectedSocket();
    const message = rehydrateMediaMessage(rawMessage, type);
    const buffer = await downloadMediaMessage(
      message,
      'buffer',
      { options: { signal } },
      { logger: this.baileysLogger, reuploadRequest: socket.updateMediaMessage },
    );
    const mimetype = message.message?.[type]?.mimetype || DEFAULT_MIMETYPES[type];
    return { buffer, mimetype };
  };

  logout = async (): Promise<void> => {
    const socket = this.socket;
    // Forget the socket first so its close event does not trigger a reconnect.
    this.socket = undefined;
    clearTimeout(this.reconnectTimer);
    try {
      await socket?.logout();
    } catch (err) {
      logger.warn('Logout call failed, clearing the session anyway', { error: String(err) });
      await socket?.end(undefined);
    }
    await this.clearSession();
    await this.start();
  };

  private connectedSocket(): WASocket {
    if (!this.socket || this.state !== 'connected') throw new Error('WhatsApp is not connected');
    return this.socket;
  }

  private onConnectionUpdate(socket: WASocket, update: Partial<ConnectionState>): void {
    if (socket !== this.socket) return;
    if (update.qr) {
      this.state = 'qr';
      this.currentQr = update.qr;
    }
    if (update.connection === 'open') {
      this.state = 'connected';
      this.currentQr = null;
      logger.info('WhatsApp connected');
    }
    if (update.connection === 'close') {
      this.socket = undefined;
      this.state = 'connecting';
      this.currentQr = null;
      const statusCode = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output
        ?.statusCode;
      const loggedOut = statusCode === DisconnectReason.loggedOut;
      logger.warn('WhatsApp connection closed', { statusCode, loggedOut });
      this.reconnectTimer = setTimeout(() => {
        void (async () => {
          if (loggedOut) await this.clearSession();
          await this.start();
        })().catch((err) => {
          logger.error('Failed to reconnect, exiting', { error: String(err) });
          process.exit(1);
        });
      }, RECONNECT_DELAY_MS);
    }
  }

  private async handleMessages(messages: Parameters<MessageStore['save']>[0], source: MessageSource): Promise<void> {
    try {
      const saved = await this.options.store.save(messages, source);
      logger.info('Stored messages', { source, received: messages.length, saved });
    } catch (err) {
      logger.error('Failed to store messages', { source, count: messages.length, error: String(err) });
    }
    if (!this.options.forwarder) return;
    try {
      await this.options.forwarder.forward(messages, source);
    } catch (err) {
      logger.error('Failed to forward messages', { source, count: messages.length, error: String(err) });
    }
  }

  private async clearSession(): Promise<void> {
    await clearPostgresAuthState(this.options.db);
    logger.info('WhatsApp session cleared');
  }
}
