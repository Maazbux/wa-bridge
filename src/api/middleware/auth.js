import { env } from '../../../config/env.js';

export function requireApiKey(req, res, next) {
  if (!env.apiKey) return next();
  const provided =
    req.header('x-api-key') ||
    req.header('authorization')?.replace(/^Bearer\s+/i, '');
  if (provided !== env.apiKey) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }
  return next();
}