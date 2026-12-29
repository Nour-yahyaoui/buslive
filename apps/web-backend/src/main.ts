import { createApp } from './bootstrap';

/** Démarrage en serveur local (dev / Render) : on écoute sur un port. */
async function main(): Promise<void> {
  const app = await createApp();
  const port = Number(process.env.PORT) || 3000;
  await app.listen(port, '0.0.0.0');
  console.log(`Web backend démarré sur http://localhost:${port}/api/v1`);
}

void main();
