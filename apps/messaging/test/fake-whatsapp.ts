import { MediaDownload, MediaType, SendTextOptions, SessionStatus, WhatsApp } from '../src/whatsapp/types';

export class FakeWhatsApp implements WhatsApp {
  sessionStatus: SessionStatus = { state: 'connected', phone: '5500000000000' };
  currentQr: string | null = null;
  /** phone -> jid for numbers that have WhatsApp */
  accounts = new Map<string, string>();
  sendError: Error | null = null;
  sent: Array<{ jid: string; text: string; isReminder?: boolean }> = [];
  mediaResponse: MediaDownload = { buffer: Buffer.from('fake-ogg-bytes'), mimetype: 'audio/ogg; codecs=opus' };
  mediaError: Error | null = null;
  downloadMediaCalls: Array<{ raw: unknown; type: MediaType }> = [];
  loggedOut = false;

  status = () => this.sessionStatus;
  qr = () => this.currentQr;
  lookup = async (phone: string) => this.accounts.get(phone) ?? null;
  sendText = async (jid: string, text: string, options?: SendTextOptions) => {
    if (this.sendError) throw this.sendError;
    this.sent.push(options?.isReminder ? { jid, text, isReminder: true } : { jid, text });
    return `FAKE-${this.sent.length}`;
  };

  downloadMedia = async (raw: unknown, type: MediaType, _signal?: AbortSignal): Promise<MediaDownload> => {
    this.downloadMediaCalls.push({ raw, type });
    if (this.mediaError) throw this.mediaError;
    return this.mediaResponse;
  };

  logout = async () => {
    this.loggedOut = true;
  };
}
