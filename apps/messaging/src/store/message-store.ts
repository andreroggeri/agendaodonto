import { Prisma, PrismaClient } from '../generated/prisma/client';
import { WAMessage, normalizeMessageContent } from '@whiskeysockets/baileys';
import logger from '../logging';

export type MessageSource = 'history' | 'live';

export interface MessageKey {
  remoteJid: string;
  id: string;
  fromMe: boolean;
}

export interface StoredMessageRecord {
  source: MessageSource;
  type: string | null;
  raw: unknown;
}

export interface MessageStore {
  /**
   * Stores messages. A message already stored is skipped, unless the stored copy has no content
   * (e.g. it failed to decrypt first) and this one has: then it is filled in.
   * Returns how many rows were inserted or filled in.
   */
  save: (messages: WAMessage[], source: MessageSource) => Promise<number>;
  /** Looks up a stored message by its WhatsApp composite key. */
  findByKey: (key: MessageKey) => Promise<StoredMessageRecord | null>;
}

const BATCH_SIZE = 500;

function toDate(ts: WAMessage['messageTimestamp']): Date {
  if (ts === null || ts === undefined) return new Date();
  const seconds = typeof ts === 'object' ? ts.toNumber() : Number(ts);
  return new Date(seconds * 1000);
}

/** JSON replacer for protobuf messages: Long -> string, bytes -> base64. */
function jsonReplacer(_key: string, value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString('base64');
  if (value && typeof value === 'object') {
    const v = value as { type?: unknown; data?: unknown; low?: unknown; high?: unknown; unsigned?: unknown };
    // Buffer.toJSON() runs before the replacer.
    if (v.type === 'Buffer' && Array.isArray(v.data)) return Buffer.from(v.data as number[]).toString('base64');
    if (typeof v.low === 'number' && typeof v.high === 'number' && typeof v.unsigned === 'boolean') {
      return (BigInt(v.high >>> 0) * BigInt(2 ** 32) + BigInt(v.low >>> 0)).toString();
    }
  }
  return value;
}

export interface ExtractedMessage {
  remoteJid: string;
  id: string;
  fromMe: boolean;
  participant: string | null;
  pushName: string | null;
  type: string | null;
  text: string | null;
  timestamp: Date;
}

export interface MessageRow extends ExtractedMessage {
  source: MessageSource;
  raw: unknown;
}

export function extractMessage(message: WAMessage): ExtractedMessage | null {
  const { remoteJid, id, fromMe, participant } = message.key;
  if (!remoteJid || !id || remoteJid === 'status@broadcast') return null;
  // Disappearing-message chats wrap the content (`ephemeralMessage.message`); store the inner type and text.
  const content = normalizeMessageContent(message.message);
  const type = content ? (Object.keys(content).find((k) => k !== 'messageContextInfo') ?? null) : null;
  const text =
    content?.conversation ??
    content?.extendedTextMessage?.text ??
    content?.imageMessage?.caption ??
    content?.videoMessage?.caption ??
    content?.documentMessage?.caption ??
    null;

  return {
    remoteJid,
    id,
    fromMe: fromMe ?? false,
    participant: participant ?? null,
    pushName: message.pushName ?? null,
    type,
    text,
    timestamp: toDate(message.messageTimestamp),
  };
}

export function toRow(message: WAMessage, source: MessageSource): MessageRow | null {
  const extracted = extractMessage(message);
  if (!extracted) return null;
  return {
    ...extracted,
    source,
    raw: JSON.parse(JSON.stringify(message, jsonReplacer)),
  };
}

export class PrismaMessageStore implements MessageStore {
  constructor(private readonly db: PrismaClient) {}

  save = async (messages: WAMessage[], source: MessageSource): Promise<number> => {
    const rows = messages.map((m) => toRow(m, source)).filter((r): r is MessageRow => r !== null);
    let saved = 0;
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      saved += await this.saveChunk(rows.slice(i, i + BATCH_SIZE));
    }
    return saved;
  };

  findByKey = async (key: MessageKey): Promise<StoredMessageRecord | null> => {
    const row = await this.db.message.findUnique({
      where: { remoteJid_id_fromMe: key },
      select: { source: true, type: true, raw: true },
    });
    return row ? { source: row.source, type: row.type, raw: row.raw } : null;
  };

  /** Inserts a chunk; if that fails, inserts its rows one by one so one bad row does not lose the rest. */
  private async saveChunk(rows: MessageRow[]): Promise<number> {
    try {
      return await this.upsert(rows);
    } catch (err) {
      logger.warn('Chunk insert failed, retrying row by row', { rows: rows.length, error: String(err) });
    }
    let saved = 0;
    for (const row of rows) {
      try {
        saved += await this.upsert([row]);
      } catch (err) {
        logger.error('Failed to store message', { remoteJid: row.remoteJid, id: row.id, error: String(err) });
      }
    }
    return saved;
  }

  /**
   * Timestamps are written as UTC strings cast to `timestamp`, matching how Prisma stores them,
   * so the server's time zone setting does not shift them.
   */
  private async upsert(rows: MessageRow[]): Promise<number> {
    const values = rows.map(
      (r) =>
        Prisma.sql`(${r.remoteJid}, ${r.id}, ${r.fromMe}, ${r.participant}, ${r.pushName}, ${r.type}, ${r.text}, ${r.timestamp.toISOString()}::timestamp, ${r.source}::"MessageSource", ${JSON.stringify(r.raw)}::jsonb, (now() AT TIME ZONE 'UTC'))`,
    );
    return await this.db.$executeRaw`
      INSERT INTO "Message" ("remoteJid", "id", "fromMe", "participant", "pushName", "type", "text", "timestamp", "source", "raw", "createdAt")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("remoteJid", "id", "fromMe") DO UPDATE SET
        "participant" = EXCLUDED."participant",
        "pushName" = COALESCE(EXCLUDED."pushName", "Message"."pushName"),
        "type" = EXCLUDED."type",
        "text" = EXCLUDED."text",
        "timestamp" = EXCLUDED."timestamp",
        "raw" = EXCLUDED."raw"
      WHERE "Message"."type" IS NULL AND EXCLUDED."type" IS NOT NULL`;
  }
}
