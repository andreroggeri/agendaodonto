export type SessionState = 'connecting' | 'qr' | 'connected';

export interface SessionStatus {
  state: SessionState;
  /** Phone number of the paired account (digits only), when connected. */
  phone: string | null;
}

export interface AudioDownload {
  buffer: Buffer;
  mimetype: string;
}

export interface SendTextOptions {
  /** When true, pre-registers the WhatsApp message id as a Reminder before sending. */
  isReminder?: boolean;
}

/** The small part of the WhatsApp socket the HTTP layer needs. Faked in tests. */
export interface WhatsApp {
  status: () => SessionStatus;
  /** Current pairing QR code, or null when there is none. */
  qr: () => string | null;
  /** Returns the WhatsApp JID for a phone (digits with country code), or null if the number has no WhatsApp. */
  lookup: (phone: string) => Promise<string | null>;
  /** Sends a text message and returns the WhatsApp message id. */
  sendText: (jid: string, text: string, options?: SendTextOptions) => Promise<string>;
  /** Downloads a stored live voice-note audio message into memory. Aborting `signal` stops the transfer. */
  downloadAudio: (rawMessage: unknown, signal?: AbortSignal) => Promise<AudioDownload>;
  /** Unpairs the device, clears the session and starts a new pairing. */
  logout: () => Promise<void>;
}
