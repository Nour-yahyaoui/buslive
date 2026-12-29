import { defineConfig } from 'prisma/config';

// Web backend : pas de migrations versionnées pour le dev (on utilise
// « prisma db push »). Le schéma est PostGIS-free (GeoJSON en JSON), adapté à Neon.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { ignoreMigrationsFolder: true },
});
