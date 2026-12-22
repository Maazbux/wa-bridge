// import { messagingService } from './messaging.service.js';

// const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// export const broadcastService = {
//   async sendBatch(sock, { recipients = [], text, media, delayMs = 1500, jitterMs = 600 }) {
//     const results = [];
//     for (const to of recipients) {
//       try {
//         const res = media
//           ? await messagingService.sendMedia(sock, { to, ...media })
//           : await messagingService.sendText(sock, { to, text });
//         results.push({ to, ok: true, id: res?.key?.id || null });
//       } catch (err) {
//         results.push({ to, ok: false, error: err.message });
//       }
//       const wait = delayMs + Math.floor(Math.random() * (jitterMs + 1));
//       await sleep(wait);
//     }
//     return results;
//   },
// };
import { sendHumanText, sendHumanMedia } from './messaging.service.js';

export const broadcastService = {
  async sendBatch(sock, { recipients = [], text, media }) {
    const results = [];
    for (const to of recipients) {
      try {
        const res = media
          ? await sendHumanMedia(sock, { to, ...media })
          : await sendHumanText(sock, { to, text });
        results.push({ to, ok: true, id: res?.sent?.key?.id || null });
      } catch (err) {
        results.push({ to, ok: false, error: err.message });
      }
    }
    return results;
  },
};