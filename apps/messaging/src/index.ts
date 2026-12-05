import 'dotenv/config';
import db from './database';
import { buildApp } from './http/app';
import logger from './logging';
import { loadSettings } from './settings';
import { PrismaMessageStore } from './store/message-store';
import { SendLedger } from './store/send-ledger';
import { BaileysWhatsApp } from './whatsapp/baileys';

void (async () => {
  const settings = loadSettings();
  logger.info('Starting messaging', { port: settings.port, authDir: settings.authDir });

  const whatsapp = new BaileysWhatsApp({
    authDir: settings.authDir,
    store: new PrismaMessageStore(db),
    baileysLogLevel: settings.baileysLogLevel,
  });
  await whatsapp.start();

  buildApp({ whatsapp, ledger: new SendLedger(db), token: settings.token }).listen(settings.port, () => {
    logger.info(`Messaging is listening on :${settings.port}`);
  });
})().catch((err) => {
  logger.error('Failed to start', { error: String(err) });
  process.exit(1);
});
