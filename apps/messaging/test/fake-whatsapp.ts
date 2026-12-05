import { SessionStatus, WhatsApp } from '../src/whatsapp/types';

export class FakeWhatsApp implements WhatsApp {
  sessionStatus: SessionStatus = { state: 'connected', phone: '5500000000000' };
  currentQr: string | null = null;
  /** phone -> jid for numbers that have WhatsApp */
  accounts = new Map<string, string>();
  sendError: Error | null = null;
  sent: Array<{ jid: string; text: string }> = [];
  loggedOut = false;

  status = () => this.sessionStatus;
  qr = () => this.currentQr;
  lookup = async (phone: string) => this.accounts.get(phone) ?? null;
  sendText = async (jid: string, text: string) => {
    if (this.sendError) throw this.sendError;
    this.sent.push({ jid, text });
    return `FAKE-${this.sent.length}`;
  };

  logout = async () => {
    this.loggedOut = true;
  };
}
