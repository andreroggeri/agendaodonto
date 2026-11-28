import express from 'express';
import logger from '../logging';
import { WhatsApp } from '../whatsapp/types';
import { requireToken } from './auth';
import { normalizePhone } from './phone';

export function buildApp({ whatsapp, token }: { whatsapp: WhatsApp; token: string }) {
  const app = express();
  app.use(express.json());

  app.get('/health', (_req, res) => res.json({ ok: true }));

  app.use(requireToken(token));

  app.post('/messages', async (req, res) => {
    const phone = normalizePhone(req.body?.phone);
    const message: unknown = req.body?.message;
    if (!phone || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({
        error: 'invalid_request',
        detail: 'phone (E.164, with country code) and message (non-empty string) are required',
      });
    }

    if (whatsapp.status().state !== 'connected') {
      return res.status(503).json({ status: 'failed', reason: 'not_connected' });
    }

    try {
      const jid = await whatsapp.lookup(phone);
      if (!jid) {
        return res.status(422).json({ status: 'no_whatsapp' });
      }
      const messageId = await whatsapp.sendText(jid, message);
      return res.json({ status: 'sent', messageId });
    } catch (err) {
      logger.error('Failed to send message', { error: String(err) });
      return res.status(502).json({ status: 'failed', reason: 'send_error' });
    }
  });

  app.get('/session/status', (_req, res) => res.json(whatsapp.status()));

  app.get('/session/qr', (_req, res) => res.json({ qr: whatsapp.qr() }));

  app.post('/session/logout', async (_req, res) => {
    try {
      await whatsapp.logout();
      res.json({ status: 'logged_out' });
    } catch (err) {
      logger.error('Logout failed', { error: String(err) });
      res.status(500).json({ error: 'logout_failed' });
    }
  });

  return app;
}
