import { OutgoingMessage, Prisma, PrismaClient } from '@prisma/client';

export type FailReason = 'not_connected' | 'send_error' | 'timeout';

export type SendResult =
  | { status: 'sent'; messageId: string }
  | { status: 'no_whatsapp' }
  | { status: 'failed'; reason: FailReason };

export type LedgerEntry = SendResult | { status: 'in_progress' };

export type Claim = { claimed: true } | { claimed: false; existing: LedgerEntry };

/** Failures that happened before anything reached WhatsApp: the same reference may try again. */
const RETRYABLE: FailReason[] = ['not_connected', 'send_error'];

function toEntry(row: OutgoingMessage): LedgerEntry {
  switch (row.status) {
    case 'sent':
      return { status: 'sent', messageId: row.messageId ?? '' };
    case 'no_whatsapp':
      return { status: 'no_whatsapp' };
    case 'failed':
      return { status: 'failed', reason: (row.reason as FailReason | null) ?? 'send_error' };
    default:
      return { status: 'in_progress' };
  }
}

/** Records one outgoing message per reference, so a reference is sent at most once. */
export class SendLedger {
  constructor(private readonly db: PrismaClient) {}

  /**
   * Claims the reference before sending. Wins when the reference is new, or when its last attempt
   * failed before sending. Otherwise returns what is stored. Relies on the primary key, so two
   * concurrent claims cannot both win.
   */
  async claim(reference: string, phone: string): Promise<Claim> {
    try {
      await this.db.outgoingMessage.create({ data: { reference, phone, status: 'in_progress' } });
      return { claimed: true };
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
    }

    const retried = await this.db.outgoingMessage.updateMany({
      where: { reference, status: 'failed', reason: { in: RETRYABLE } },
      data: { phone, status: 'in_progress', reason: null, messageId: null },
    });
    if (retried.count === 1) return { claimed: true };

    const row = await this.db.outgoingMessage.findUniqueOrThrow({ where: { reference } });
    return { claimed: false, existing: toEntry(row) };
  }

  async finish(reference: string, result: SendResult): Promise<void> {
    await this.db.outgoingMessage.update({
      where: { reference },
      data: {
        status: result.status,
        reason: result.status === 'failed' ? result.reason : null,
        messageId: result.status === 'sent' ? result.messageId : null,
      },
    });
  }
}
