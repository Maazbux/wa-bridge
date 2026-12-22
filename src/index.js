import { env } from '../config/env.js';
import { createServer } from './api/server.js';
import { initWhatsAppClient } from './whatsapp/client.js';

async function bootstrap() {
  const wa = await initWhatsAppClient();
  const app = createServer(wa);
  app.listen(env.port, () => {
    console.log(`WhatsApp bridge listening on :${env.port}`);
  });
}

bootstrap();