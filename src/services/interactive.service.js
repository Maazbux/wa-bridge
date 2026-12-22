import { normalizeJid } from '../whatsapp/normalizer.js';

export const interactiveService = {
  async sendPoll(sock, { to, question, options, selectableCount = 1 }) {
    return sock.sendMessage(normalizeJid(to), {
      poll: { name: question, values: options, selectableCount },
    });
  },

  async sendButtonsBestEffort(sock, { to, text, footer, buttons = [], urlButton, fallbackText }) {
    const jid = normalizeJid(to);
    try {
      const interactiveButtons = [
        ...buttons.map((b, i) => ({
          name: 'quick_reply',
          buttonParamsJson: JSON.stringify({
            display_text: b.title,
            id: b.id || `btn_${i}`,
          }),
        })),
        ...(urlButton
          ? [
              {
                name: 'cta_url',
                buttonParamsJson: JSON.stringify({
                  display_text: urlButton.label,
                  url: urlButton.url,
                  merchant_url: urlButton.url,
                }),
              },
            ]
          : []),
      ];

      return await sock.sendMessage(jid, {
        interactiveMessage: {
          body: { text },
          footer: footer ? { text: footer } : undefined,
          nativeFlowMessage: { buttons: interactiveButtons },
        },
      });
    } catch (err) {
      const lines = [text];
      if (urlButton?.url) lines.push(`${urlButton.label}: ${urlButton.url}`);
      if (fallbackText) lines.push(fallbackText);
      const sent = await sock.sendMessage(jid, { text: lines.join('\n') });
      return { fallback: true, reason: err.message, sent };
    }
  },
};