export type SessionState = 'connecting' | 'qr' | 'connected';

export interface SessionStatus {
  state: SessionState;
  /** Phone number of the paired account (digits only), when connected. */
  phone: string | null;
}

/** Stored live media that the HTTP layer can download. */
export type MediaType = 'audioMessage' | 'imageMessage';

export interface MediaDownload {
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
  /** Downloads a stored live voice note or image into memory. Aborting `signal` stops the transfer. */
  downloadMedia: (rawMessage: unknown, type: MediaType, signal?: AbortSignal) => Promise<MediaDownload>;
  /** Unpairs the device, clears the session and starts a new pairing. */
  logout: () => Promise<void>;
}
