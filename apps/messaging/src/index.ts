import 'dotenv/config';
import { serve } from '@hono/node-server';
import db from './database';
import { buildApp } from './http/app';
import { HttpMessageForwarder } from './ingest/forwarder';
import logger from './logging';
import { loadSettings } from './settings';
import { PrismaMessageStore } from './store/message-store';
import { SendLedger } from './store/send-ledger';
import { BaileysWhatsApp } from './whatsapp/baileys';

void (async () => {
  const settings = loadSettings();
  let forwarder: HttpMessageForwarder | undefined;
  if (settings.backendUrl && settings.serviceToken) {
    forwarder = new HttpMessageForwarder({
      backendUrl: settings.backendUrl,
      serviceToken: settings.serviceToken,
    });
  } else if (settings.backendUrl || settings.serviceToken) {
    logger.warn('Message forwarding disabled: both BACKEND_URL and SERVICE_TOKEN must be set', {
      hasBackendUrl: Boolean(settings.backendUrl),
      hasServiceToken: Boolean(settings.serviceToken),
    });
  }

  logger.info('Starting messaging', {
    port: settings.port,
    forwardingEnabled: Boolean(forwarder),
  });

  const whatsapp = new BaileysWhatsApp({
    db,
    store: new PrismaMessageStore(db),
    baileysLogLevel: settings.baileysLogLevel,
    forwarder,
  });
  await whatsapp.start();

  const app = buildApp({ whatsapp, ledger: new SendLedger(db), token: settings.token });
  serve({ fetch: app.fetch, port: settings.port }, () => {
    logger.info(`Messaging is listening on :${settings.port}`);
  });
})().catch((err) => {
  logger.error('Failed to start', { error: String(err) });
  process.exit(1);
});
