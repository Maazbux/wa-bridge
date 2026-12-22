const seenIds = new Map();
const DEDUPE_TTL_MS = 2 * 60 * 1000;

export function isDuplicateMessage(id) {
  const now = Date.now();
  for (const [k, exp] of seenIds.entries()) {
    if (exp <= now) seenIds.delete(k);
  }
  if (!id) return false;
  if (seenIds.has(id)) return true;
  seenIds.set(id, now + DEDUPE_TTL_MS);
  return false;
}

function unwrapMessageContent(msg) {
  let content = msg?.message;
  if (!content) return null;

  for (let i = 0; i < 4; i += 1) {
    if (content.ephemeralMessage?.message) content = content.ephemeralMessage.message;
    else if (content.viewOnceMessage?.message) content = content.viewOnceMessage.message;
    else if (content.viewOnceMessageV2?.message) content = content.viewOnceMessageV2.message;
    else if (content.documentWithCaptionMessage?.message) content = content.documentWithCaptionMessage.message;
    else break;
  }
  return content;
}

export function extractMessagePayload(msg) {
  const key = msg?.key || {};
  if (!key.id || key.fromMe) return null;
  if (!key.remoteJid || key.remoteJid === 'status@broadcast' || key.remoteJid.endsWith('@newsletter')) {
    return null;
  }

  const content = unwrapMessageContent(msg);
  if (!content) return null;

  const hasPayload =
    content.conversation ||
    content.extendedTextMessage ||
    content.imageMessage ||
    content.audioMessage ||
    content.videoMessage ||
    content.documentMessage;

  if (
    (content.protocolMessage || content.reactionMessage || content.senderKeyDistributionMessage) &&
    !hasPayload
  ) {
    return null;
  }

  const text = (
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    content.documentMessage?.caption ||
    ''
  ).trim();

  let media = null;
  if (content.imageMessage) {
    media = {
      kind: 'image',
      mimetype: content.imageMessage.mimetype || 'image/jpeg',
      fileName: null,
    };
  } else if (content.audioMessage) {
    media = {
      kind: content.audioMessage.ptt ? 'voice' : 'audio',
      mimetype: content.audioMessage.mimetype || 'audio/ogg',
      fileName: null,
    };
  } else if (content.videoMessage) {
    media = {
      kind: 'video',
      mimetype: content.videoMessage.mimetype || 'video/mp4',
      fileName: null,
    };
  } else if (content.documentMessage) {
    media = {
      kind: 'document',
      mimetype: content.documentMessage.mimetype || 'application/octet-stream',
      fileName: content.documentMessage.fileName || 'file',
    };
  }

  if (!text && !media) return null;

  const phoneJid =
    key.remoteJidAlt ||
    (key.remoteJid.endsWith('@s.whatsapp.net') ? key.remoteJid : null);

  return {
    messageId: key.id,
    remoteJid: key.remoteJid,
    phoneJid,
    text,
    media,
    content,
    rawKey: key,
  };
}