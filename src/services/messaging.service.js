import { env } from '../../config/env.js';

let queueTail = Promise.resolve();
let pendingCount = 0;
const lastSentByJid = new Map();
const sentTimestamps = [];
const seenIdempotencyKeys = new Map();
const inFlightKeys = new Set();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function normalizeJid(input) {
  if (!input) return null;
  if (input.includes('@')) return input.trim();
  const digits = String(input).replace(/\D/g, '');
  return digits ? `${digits}@s.whatsapp.net` : null;
}

function pruneTimestamps(now) {
  const oneDayAgo = now - 86_400_000;
  while (sentTimestamps.length && sentTimestamps[0] < oneDayAgo) {
    sentTimestamps.shift();
  }
}

export function getMessagingStats() {
  const now = Date.now();
  const oneHourAgo = now - 3600_000;
  pruneTimestamps(now);

  return {
    pendingQueue: pendingCount,
    sentLastHour: sentTimestamps.filter((t) => t >= oneHourAgo).length,
    sentLastDay: sentTimestamps.length,
    maxPerHour: env.maxPerHour,
    maxPerDay: env.maxPerDay,
  };
}

function assertCaps(now) {
  const oneHourAgo = now - 3600_000;
  pruneTimestamps(now);

  const lastHourCount = sentTimestamps.filter((t) => t >= oneHourAgo).length;
  const lastDayCount = sentTimestamps.length;

  if (lastHourCount >= env.maxPerHour) {
    const err = new Error(`RATE_LIMIT_HOUR: exceeded ${env.maxPerHour}/hr`);
    err.statusCode = 429;
    throw err;
  }
  if (lastDayCount >= env.maxPerDay) {
    const err = new Error(`RATE_LIMIT_DAY: exceeded ${env.maxPerDay}/day`);
    err.statusCode = 429;
    throw err;
  }
}

function cleanupIdempotency(now) {
  for (const [k, exp] of seenIdempotencyKeys.entries()) {
    if (exp <= now) seenIdempotencyKeys.delete(k);
  }
}

function computeTypingMs(text = '') {
  const estimated = Math.min(env.typingMaxMs, Math.max(env.typingMinMs, text.length * 45));
  return randomInt(Math.max(500, estimated - 400), estimated + 500);
}

export function enqueueOutbound(taskFn, { idempotencyKey, countTowardCap = true } = {}) {
  const now = Date.now();
  cleanupIdempotency(now);

  if (idempotencyKey) {
    if (seenIdempotencyKeys.has(idempotencyKey)) {
      return Promise.resolve({ deduplicated: true, idempotencyKey });
    }
    if (inFlightKeys.has(idempotencyKey)) {
      return Promise.resolve({ deduplicated: true, inFlight: true, idempotencyKey });
    }
    inFlightKeys.add(idempotencyKey);
  }

  pendingCount += 1;

  const run = queueTail.then(async () => {
    const jitter = randomInt(0, env.jitterMs);
    await sleep(env.defaultDelayMs + jitter);

    if (countTowardCap) {
      assertCaps(Date.now());
    }

    const result = await taskFn();

    if (countTowardCap) {
      sentTimestamps.push(Date.now());
    }
    if (idempotencyKey) {
      seenIdempotencyKeys.set(idempotencyKey, Date.now() + 24 * 3600_000);
    }
    return result;
  });

  queueTail = run
    .catch(() => {})
    .finally(() => {
      pendingCount = Math.max(0, pendingCount - 1);
      if (idempotencyKey) {
        inFlightKeys.delete(idempotencyKey);
      }
    });

  return run;
}

async function ensureRecipientReady(sock, jid) {
  const now = Date.now();
  const prev = lastSentByJid.get(jid) || 0;
  if (now - prev < env.minRecipientGapMs) {
    await sleep(env.minRecipientGapMs - (now - prev));
  }

  if (!jid.endsWith('@g.us') && typeof sock.onWhatsApp === 'function') {
    const checks = await sock.onWhatsApp(jid.replace('@s.whatsapp.net', ''));
    if (!checks?.[0]?.exists) {
      const err = new Error('NUMBER_NOT_ON_WHATSAPP');
      err.statusCode = 400;
      throw err;
    }
  }
}

export async function sendHumanText(sock, { to, text, quoted, idempotencyKey }) {
  const jid = normalizeJid(to);
  if (!jid) {
    const err = new Error('INVALID_RECIPIENT');
    err.statusCode = 400;
    throw err;
  }

  return enqueueOutbound(
    async () => {
      await ensureRecipientReady(sock, jid);

      await sock.presenceSubscribe(jid).catch(() => {});
      await sock.sendPresenceUpdate('composing', jid).catch(() => {});
      await sleep(computeTypingMs(text));
      await sock.sendPresenceUpdate('paused', jid).catch(() => {});

      const sent = await sock.sendMessage(jid, { text }, quoted ? { quoted } : undefined);
      lastSentByJid.set(jid, Date.now());
      return { sent, jid };
    },
    { idempotencyKey, countTowardCap: true }
  );
}

export async function sendHumanMedia(sock, { to, kind, base64, mimetype, fileName, caption, idempotencyKey }) {
  const jid = normalizeJid(to);
  if (!jid) {
    const err = new Error('INVALID_RECIPIENT');
    err.statusCode = 400;
    throw err;
  }

  return enqueueOutbound(
    async () => {
      await ensureRecipientReady(sock, jid);

      const buffer = Buffer.from(base64, 'base64');
      let content;
      if (kind === 'image') content = { image: buffer, mimetype, caption };
      else if (kind === 'video') content = { video: buffer, mimetype, caption };
      else if (kind === 'audio') content = { audio: buffer, mimetype, ptt: false };
      else content = { document: buffer, mimetype, fileName: fileName || 'file', caption };

      await sock.presenceSubscribe(jid).catch(() => {});
      await sock.sendPresenceUpdate('composing', jid).catch(() => {});
      await sleep(randomInt(800, 2000));
      await sock.sendPresenceUpdate('paused', jid).catch(() => {});

      const sent = await sock.sendMessage(jid, content);
      lastSentByJid.set(jid, Date.now());
      return { sent, jid };
    },
    { idempotencyKey, countTowardCap: true }
  );
}

export async function markMessageReadDelayed(sock, key, { idempotencyKey, delayMs } = {}) {
  return enqueueOutbound(
    async () => {
      const waitMs = delayMs ?? randomInt(900, 2600);
      await sleep(waitMs);
      const keys = Array.isArray(key) ? key : [key];
      await sock.readMessages(keys);
      return { read: true, count: keys.length };
    },
    { idempotencyKey, countTowardCap: false }
  );
}