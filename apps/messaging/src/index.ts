import 'dotenv/config';
import { serve } from '@hono/node-server';
import { createPrismaClient } from './database';
import { buildApp } from './http/app';
import { HttpMessageForwarder } from './ingest/forwarder';
import logger from './logging';
import { loadSettings } from './settings';
import { PrismaMessageStore } from './store/message-store';
import { SendLedger } from './store/send-ledger';
import { BaileysWhatsApp } from './whatsapp/baileys';

void (async () => {
  const settings = loadSettings();
  const db = createPrismaClient();
  const ledger = new SendLedger(db);
  let forwarder: HttpMessageForwarder | undefined;
  if (settings.backendUrl && settings.serviceToken) {
    forwarder = new HttpMessageForwarder({
      backendUrl: settings.backendUrl,
      serviceToken: settings.serviceToken,
      reminderLookup: ledger,
    });
  } else if (settings.backendUrl || settings.serviceToken) {
    logger.warn('Message forwarding disabled: both BACKEND_URL and SERVICE_TOKEN must be set', {
      hasBackendUrl: Boolean(settings.backendUrl),
      hasServiceToken: Boolean(settings.serviceToken),
    });
  }

  logger.info('Starting messaging', {
    port: settings.port,
    syncFullHistory: settings.syncFullHistory,
    forwardingEnabled: Boolean(forwarder),
  });

  const store = new PrismaMessageStore(db);
  const whatsapp = new BaileysWhatsApp({
    db,
    store,
    baileysLogLevel: settings.baileysLogLevel,
    syncFullHistory: settings.syncFullHistory,
    forwarder,
  });
  await whatsapp.start();

  const app = buildApp({ whatsapp, ledger, store, token: settings.token });
  serve({ fetch: app.fetch, port: settings.port }, () => {
    logger.info(`Messaging is listening on :${settings.port}`);
  });
})().catch((err) => {
  logger.error('Failed to start', { error: String(err) });
  process.exit(1);
});
