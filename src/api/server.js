import express from 'express';
import QRCode from 'qrcode';
import { env } from '../../config/env.js';
import { requireApiKey } from './middleware/auth.js';
import {
  sendHumanText,
  sendHumanMedia,
  markMessageReadDelayed,
  getMessagingStats,
} from '../services/messaging.service.js';
import { interactiveService } from '../services/interactive.service.js';
import { broadcastService } from '../services/broadcast.service.js';

function isQrAuthorized(req) {
  const expectedKey = env.apiKey || process.env.API_KEY;
  if (!expectedKey) return false;

  const headerKey = req.header('x-api-key');
  const queryKey = typeof req.query?.key === 'string' ? req.query.key : '';
  return headerKey === expectedKey || queryKey === expectedKey;
}

export function createServer(waState) {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      port: env.port,
      status: waState.status,
      hasQr: Boolean(waState.qr),
      messaging: getMessagingStats(),
    });
  });

  app.get('/qr', async (req, res) => {
    if (!isQrAuthorized(req)) {
      return res.status(401).json({ ok: false, error: 'UNAUTHORIZED' });
    }

    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');

    if (waState.status === 'connected') {
      return res.type('html').send(`
        <!doctype html>
        <html>
          <body style="font-family:sans-serif;padding:32px;text-align:center;">
            <h2>WhatsApp already connected</h2>
            <p>Session active hai, abhi naye QR ki zaroorat nahi.</p>
          </body>
        </html>
      `);
    }

    if (!waState.qr) {
      return res.status(202).type('html').send(`
        <!doctype html>
        <html>
          <head><meta http-equiv="refresh" content="5"></head>
          <body style="font-family:sans-serif;padding:32px;text-align:center;">
            <h2>QR abhi ready nahi hai</h2>
            <p>Status: ${waState.status || 'connecting'} — har 5 second mein refresh ho raha hai...</p>
          </body>
        </html>
      `);
    }

    try {
      const qrDataUrl = await QRCode.toDataURL(waState.qr, { width: 320, margin: 2 });
      return res.type('html').send(`
        <!doctype html>
        <html>
          <head><meta http-equiv="refresh" content="12"></head>
          <body style="font-family:sans-serif;padding:32px;text-align:center;">
            <h2>Scan WhatsApp QR</h2>
            <img src="${qrDataUrl}" alt="WhatsApp QR Code" />
            <p>Har 12 second mein refresh hota hai. Status: ${waState.status || 'pending'}</p>
          </body>
        </html>
      `);
    } catch (_err) {
      return res.status(500).type('html').send('<h3>QR render error</h3>');
    }
  });

  app.post('/v1/actions', requireApiKey, async (req, res) => {
    const { action, payload = {} } = req.body || {};
    const idempotencyKey =
      req.header('x-idempotency-key') || payload.idempotencyKey || null;

    if (!waState.sock || waState.status !== 'connected') {
      return res.status(503).json({
        ok: false,
        error: 'WHATSAPP_NOT_CONNECTED',
        status: waState.status,
      });
    }

    try {
      if (action === 'send_text') {
        const result = await sendHumanText(waState.sock, { ...payload, idempotencyKey });
        return res.json({ ok: true, action, result });
      }

      if (action === 'send_media') {
        const result = await sendHumanMedia(waState.sock, { ...payload, idempotencyKey });
        return res.json({ ok: true, action, result });
      }

      if (action === 'send_poll') {
        const result = await interactiveService.sendPoll(waState.sock, payload);
        return res.json({ ok: true, action, result });
      }

      if (action === 'send_buttons') {
        const result = await interactiveService.sendButtonsBestEffort(waState.sock, payload);
        return res.json({ ok: true, action, result });
      }

      if (action === 'batch_send') {
        const result = await broadcastService.sendBatch(waState.sock, {
          delayMs: env.defaultDelayMs,
          jitterMs: env.jitterMs,
          ...payload,
        });
        return res.json({ ok: true, action, result });
      }

      if (action === 'mark_read') {
        const key = payload.key || payload.rawKey;
        if (!key) {
          return res.status(400).json({ ok: false, error: 'MISSING_MESSAGE_KEY' });
        }
        const result = await markMessageReadDelayed(waState.sock, key, {
          idempotencyKey,
          delayMs: payload.delayMs,
        });
        return res.json({ ok: true, action, result });
      }

      return res.status(400).json({ ok: false, error: 'UNSUPPORTED_ACTION', action });
    } catch (err) {
      const code = err.statusCode || (String(err.message).startsWith('RATE_LIMIT_') ? 429 : 500);
      return res.status(code).json({
        ok: false,
        error: err.message,
        messaging: getMessagingStats(),
      });
    }
  });

  return app;
}