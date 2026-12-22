export function normalizeJid(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('Recipient or JID is required');
  if (raw.includes('@')) return raw;
  const digits = raw.replace(/\D/g, '');
  if (!digits) throw new Error('Invalid phone number');
  return `${digits}@s.whatsapp.net`;
}