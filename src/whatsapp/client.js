import fs from 'fs';
import path from 'path';
import pino from 'pino';
import qrcodeTerminal from 'qrcode-terminal';
import {
  makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadMediaMessage,
} from '@whiskeysockets/baileys';
import { env } from '../../config/env.js';
import { dispatchToWebhook } from './router.js';
import { isDuplicateMessage, extractMessagePayload } from './incoming-guard.js';

const CLEANABLE_PREFIXES = ['pre-key-', 'session-', 'sender-key-'];

function cleanupStaleAuthFiles(authDir, maxAgeDays, logger) {
  const maxAgeMs = maxAgeDays * 86_400_000;
  const now = Date.now();
  let removed = 0;

  try {
    const entries = fs.readdirSync(authDir);
    for (const file of entries) {
      if (file === 'creds.json') continue;
      if (!CLEANABLE_PREFIXES.some((prefix) => file.startsWith(prefix))) continue;

      const fullPath = path.join(authDir, file);
      const stat = fs.statSync(fullPath);
      if (stat.isFile() && now - stat.mtimeMs > maxAgeMs) {
        fs.unlinkSync(fullPath);
        removed += 1;
      }
    }
    if (removed > 0) {
      logger.info({ removed, maxAgeDays }, 'Cleaned stale auth_info cache files');
    }
  } catch (err) {
    logger.warn({ err: err.message }, 'Auth cleanup skipped/failed');
  }
}

export async function initWhatsAppClient() {
  fs.mkdirSync(env.authDir, { recursive: true });
  const logger = pino({ level: env.logLevel });

  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let isConnecting = false;

  const state = {
    sock: null,
    status: 'starting',
    qr: null,
    markRead: async (keys) => {
      if (!state.sock || state.status !== 'connected') {
        throw new Error('WHATSAPP_NOT_CONNECTED');
      }
      const list = Array.isArray(keys) ? keys : [keys];
      return state.sock.readMessages(list);
    },
  };

  if (env.authCleanupEnabled) {
    setInterval(() => {
      if (state.status === 'connected') {
        cleanupStaleAuthFiles(env.authDir, env.authCleanupDays, logger);
      }
    }, env.authCleanupIntervalMs).unref();
  }

  function scheduleReconnect() {
    if (reconnectTimer || state.status === 'logged_out') return;
    reconnectAttempts += 1;
    const delay = Math.min(60_000, 3000 * 2 ** Math.min(reconnectAttempts - 1, 4));
    logger.warn({ reconnectAttempts, delayMs: delay }, 'Scheduling WhatsApp reconnect');

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect().catch((err) => {
        logger.error({ err: err.message }, 'Reconnect attempt failed');
      });
    }, delay);
  }

  async function connect() {
    if (isConnecting) return;
    isConnecting = true;

    try {
      const { state: authState, saveCreds } = await useMultiFileAuthState(env.authDir);
      const { version } = await fetchLatestBaileysVersion();

      const sock = makeWASocket({
        version,
        auth: authState,
        logger,
        browser: ['crm2automation', 'Chrome', '1.0.0'],
      });

      state.sock = sock;
      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          state.qr = qr;
          state.status = 'qr_ready';
          logger.info('Scan this QR code in WhatsApp -> Linked Devices:');
          try {
            qrcodeTerminal.generate(qr, { small: true });
          } catch {
            logger.info({ qr }, 'QR string generated');
          }
        }

        if (connection === 'open') {
          reconnectAttempts = 0;
          if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
          }
          state.qr = null;
          state.status = 'connected';
          logger.info('WhatsApp session connected');
          await dispatchToWebhook('connection.open', { status: 'connected' }).catch(() => {});
        }

        if (connection === 'close') {
          const code = lastDisconnect?.error?.output?.statusCode;
          const loggedOut = code === DisconnectReason.loggedOut;
          logger.warn({ code, loggedOut }, 'WhatsApp connection closed');

          if (loggedOut) {
            state.qr = null;
            state.status = 'disconnected';
            reconnectAttempts = 0;
            logger.warn('Logged out from WhatsApp. Clearing authDir and scheduling fresh QR.');
            try {
              for (const entry of fs.readdirSync(env.authDir)) {
                fs.rmSync(`${env.authDir}/${entry}`, { recursive: true, force: true });
              }
            } catch (err) {
              logger.error({ err: err.message }, 'Failed to clear authDir on logout');
            }
            scheduleReconnect();
          } else {
            state.status = 'disconnected';
            scheduleReconnect();
          }
        }
      });

      sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return;

        for (const msg of messages || []) {
          const parsed = extractMessagePayload(msg);
          if (!parsed) continue;
          if (isDuplicateMessage(parsed.messageId)) continue;

          let media = null;
          if (parsed.media) {
            const targetContent = parsed.content || msg.message;

            try {
              const buffer = await downloadMediaMessage(
                { key: msg.key, message: targetContent },
                'buffer',
                {},
                { logger }
              );

              media = {
                kind: parsed.media.kind,
                mimetype: parsed.media.mimetype,
                fileName: parsed.media.fileName,
                base64: Buffer.from(buffer).toString('base64'),
              };
            } catch (err) {
              logger.warn({ err: err.message, messageId: parsed.messageId }, 'media download failed');
              media = {
                kind: parsed.media.kind,
                mimetype: parsed.media.mimetype,
                fileName: parsed.media.fileName,
                error: err.message,
              };
            }
          }

          await dispatchToWebhook('message.incoming', {
            remoteJid: parsed.remoteJid,
            phoneJid: parsed.phoneJid,
            participant: msg.key?.participant || null,
            messageId: parsed.messageId,
            pushName: msg.pushName || null,
            messageTimestamp: msg.messageTimestamp || null,
            text: parsed.text,
            media,
            rawKey: msg.key,
          }).catch((err) => {
            logger.warn({ err: err.message, messageId: parsed.messageId }, 'webhook dispatch failed');
          });
        }
      });

      sock.ev.on('messages.update', async (updates) => {
        await dispatchToWebhook('message.status', { updates }).catch(() => {});
      });
    } finally {
      isConnecting = false;
    }
  }

  await connect();
  return state;
}