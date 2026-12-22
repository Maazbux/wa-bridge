import 'dotenv/config';

export const env = {
  port: Number(process.env.PORT || 5050),
  apiKey: process.env.API_KEY || '',
  webhookUrl: process.env.WEBHOOK_URL || 'https://n8n.crm2automation.com/webhook/wa-incoming',
  webhookSecret: process.env.WEBHOOK_SECRET || '',
  webhookTimeoutMs: Number(process.env.WEBHOOK_TIMEOUT_MS || 10_000),
  authDir: process.env.AUTH_DIR || '/app/auth_info',
  authCleanupEnabled: String(process.env.AUTH_CLEANUP_ENABLED ?? 'true') === 'true',
  authCleanupDays: Number(process.env.AUTH_CLEANUP_DAYS || 14),
  authCleanupIntervalMs: Number(process.env.AUTH_CLEANUP_INTERVAL_MS || 24 * 3600_000),
  defaultDelayMs: Number(process.env.DEFAULT_DELAY_MS || 1500),
  jitterMs: Number(process.env.JITTER_MS || 1200),
  typingMinMs: Number(process.env.TYPING_MIN_MS || 1000),
  typingMaxMs: Number(process.env.TYPING_MAX_MS || 4000),
  minRecipientGapMs: Number(process.env.MIN_RECIPIENT_GAP_MS || 15000),
  maxPerHour: Number(process.env.MAX_PER_HOUR || 60),
  maxPerDay: Number(process.env.MAX_PER_DAY || 300),
  logLevel: process.env.LOG_LEVEL || 'info',
};