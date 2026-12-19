import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Read lazily: `prisma generate` runs without a database (npm ci, Docker build).
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
