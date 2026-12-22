import { env } from '../../config/env.js';

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function dispatchToWebhook(eventType, payload = {}, options = {}) {
  if (!env.webhookUrl) return { skipped: true, reason: 'NO_WEBHOOK_URL' };

  // Guard incoming messages so empty/phantom events never hit n8n
  if (eventType === 'message.incoming') {
    const hasText = typeof payload.text === 'string' && payload.text.trim().length > 0;
    const hasMedia = Boolean(
      payload.media && (payload.media.base64 || payload.media.url || payload.media.kind || payload.media.error)
    );
    if (!payload.messageId || (!hasText && !hasMedia)) {
      return { skipped: true, reason: 'EMPTY_INCOMING_PAYLOAD' };
    }
  }

  const timeoutMs = options.timeoutMs ?? env.webhookTimeoutMs ?? 10_000;
  const maxRetries = options.maxRetries ?? 2;

  const headers = {
    'Content-Type': 'application/json',
    'X-Event-Type': eventType,
  };
  if (env.webhookSecret) headers['x-webhook-secret'] = env.webhookSecret;
  if (payload.messageId) headers['X-Message-Id'] = String(payload.messageId);
  if (options.idempotencyKey) headers['X-Idempotency-Key'] = String(options.idempotencyKey);

  const body = JSON.stringify({
    event: eventType,
    timestamp: new Date().toISOString(),
    ...payload,
  });

  let lastError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(env.webhookUrl, {
        method: 'POST',
        headers,
        body,
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (res.ok) {
        return { ok: true, status: res.status, attempts: attempt + 1 };
      }

      lastError = new Error(`WEBHOOK_HTTP_${res.status}`);
      if (!RETRYABLE_STATUS.has(res.status) || attempt === maxRetries) {
        throw lastError;
      }
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (attempt === maxRetries) {
        throw lastError;
      }
    }

    const backoffMs = Math.min(4000, 400 * 2 ** attempt) + Math.floor(Math.random() * 150);
    await sleep(backoffMs);
  }

  throw lastError;
}