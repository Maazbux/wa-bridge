import express from 'express';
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