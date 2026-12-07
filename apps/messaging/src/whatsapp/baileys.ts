import makeWASocket, {
  Browsers,
  ConnectionState,
  DisconnectReason,
  WASocket,
  fetchLatestBaileysVersion,
} from '@whiskeysockets/baileys';
import { PrismaClient } from '@prisma/client';
import pino from 'pino';
import { MessageForwarder } from '../ingest/forwarder';
import logger from '../logging';
import { MessageSource, MessageStore } from '../store/message-store';
import { clearPostgresAuthState, usePostgresAuthState } from './pg-auth-state';
import { RetryCounterCache } from './retry-counter-cache';
import { SessionState, SessionStatus, WhatsApp } from './types';

const RECONNECT_DELAY_MS = 3_000;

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

  constructor(private readonly options: Options) {}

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
      logger: pino({ level: this.options.baileysLogLevel }),
      msgRetryCounterCache: new RetryCounterCache(),
    });
    this.socket = socket;

    socket.ev.process(async (events) => {
      if (events['creds.update']) await saveCreds();
      if (events['connection.update']) this.onConnectionUpdate(socket, events['connection.update']);
      if (events['contacts.upsert']) this.options.forwarder?.recordContacts(events['contacts.upsert']);
      if (events['contacts.update']) this.options.forwarder?.recordContacts(events['contacts.update']);
      if (events['chats.phoneNumberShare']) {
        const { lid, jid } = events['chats.phoneNumberShare'];
        this.options.forwarder?.recordLidMapping(lid, jid);
      }
      if (events['messaging-history.set']) {
        const { chats, contacts, messages } = events['messaging-history.set'];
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

  sendText = async (jid: string, text: string): Promise<string> => {
    const sent = await this.connectedSocket().sendMessage(jid, { text });
    if (!sent?.key.id) throw new Error('WhatsApp returned no message id');
    return sent.key.id;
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
      socket?.end(undefined);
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
