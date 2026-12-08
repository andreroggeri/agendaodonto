import { WAMessage } from '@whiskeysockets/baileys';
import { describe, expect, it, vi } from 'vitest';
import { toRow } from '../src/store/message-store';
import { BaileysWhatsApp, rehydrateAudioMessage } from '../src/whatsapp/baileys';

const JID = '5511900000000@s.whatsapp.net';

describe('rehydrateAudioMessage', () => {
  it('converts base64 audio binary fields back into Buffers without mutating input', () => {
    const b = (n: number[]) => Uint8Array.from(n);
    const fields = { mediaKey: b([1, 2]), fileSha256: b([3, 4]), fileEncSha256: b([5, 6]), waveform: b([7, 8]) };
    const original: WAMessage = {
      key: { remoteJid: JID, id: 'AUDIO_1', fromMe: false },
      message: { audioMessage: { url: 'https://mmg.whatsapp.net/fake', mimetype: 'audio/ogg', ...fields } },
    };
    const raw = toRow(original, 'live')!.raw as { message: { audioMessage: { mediaKey: unknown } } };
    const audio = rehydrateAudioMessage(raw).message!.audioMessage!;
    for (const [k, expected] of Object.entries(fields) as Array<[keyof typeof fields, Uint8Array]>) {
      expect(audio[k]).toBeInstanceOf(Uint8Array);
      expect(Buffer.from(audio[k]!)).toEqual(Buffer.from(expected));
    }
    expect(typeof raw.message.audioMessage.mediaKey).toBe('string');
  });

  it('unwraps voice notes from disappearing-message chats', () => {
    const wrapped: WAMessage = {
      key: { remoteJid: JID, id: 'AUDIO_2', fromMe: false },
      message: {
        ephemeralMessage: { message: { audioMessage: { mimetype: 'audio/ogg', mediaKey: Uint8Array.from([9]) } } },
      },
    };
    const row = toRow(wrapped, 'live')!;
    expect(row.type).toBe('audioMessage');
    const audio = rehydrateAudioMessage(row.raw).message!.audioMessage!;
    expect(audio.mimetype).toBe('audio/ogg');
    expect(Buffer.from(audio.mediaKey!)).toEqual(Buffer.from([9]));
  });

  it('rejects a stored directPath that could change the download host', () => {
    const raw = (directPath: unknown) => ({ message: { audioMessage: { directPath } } });
    expect(rehydrateAudioMessage(raw('/v/t62/audio.enc')).message!.audioMessage!.directPath).toBe('/v/t62/audio.enc');
    expect(() => rehydrateAudioMessage(raw('@attacker.example/x'))).toThrow('directPath');
    expect(() => rehydrateAudioMessage(raw(42))).toThrow('directPath');
  });

  it('throws when raw payload does not contain an audioMessage', () => {
    expect(() => rehydrateAudioMessage(null)).toThrow('not an object');
    expect(() => rehydrateAudioMessage({ key: { id: 'X' } })).toThrow('no message payload');
    expect(() => rehydrateAudioMessage({ message: { conversation: 'oi' } })).toThrow('no audioMessage payload');
  });
});

describe('BaileysWhatsApp.sendText', () => {
  it('pre-registers Reminder messageId before sendMessage and skips registration otherwise', async () => {
    const events: string[] = [];
    const registerReminderMessageId = vi.fn<(id: string) => void>((id) => events.push(`reg:${id}`));
    const sendMessage = vi.fn<(...a: unknown[]) => Promise<{ key: { id: string } }>>(async (_j, _c, opts) => {
      const id = (opts as { messageId?: string } | undefined)?.messageId ?? 'AUTO_ID';
      events.push(`send:${id}`);
      return { key: { id } };
    });
    const opts = { db: {} as never, store: {} as never, baileysLogLevel: 'silent' };
    const wa = new BaileysWhatsApp({ ...opts, forwarder: { registerReminderMessageId } as never });
    Object.assign(wa, { state: 'connected', socket: { user: { id: '5511900000000:1@s.whatsapp.net' }, sendMessage } });

    const remId = await wa.sendText(JID, 'Lembrete', { isReminder: true });
    expect(events).toEqual([`reg:${remId}`, `send:${remId}`]);
    expect(sendMessage).toHaveBeenLastCalledWith(JID, { text: 'Lembrete' }, { messageId: remId });
    expect(await wa.sendText(JID, 'Oi')).toBe('AUTO_ID');
    expect(registerReminderMessageId).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenLastCalledWith(JID, { text: 'Oi' }, undefined);
  });
});
