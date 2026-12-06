import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Optional so `prisma generate` works at build time, where no database is set.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
