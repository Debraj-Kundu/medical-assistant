import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { Seeder } from './seed.service';

async function main() {
  // Seeding writes ~1,000 calls. DATABASE_URL carries connection_limit=1 for the transaction pooler, which would make
  // every write wait for the one before it. The session pooler (DIRECT_URL) allows a real pool, so use that here.
  const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL || process.env.DATABASE_URL });
  try {
    await new Seeder(prisma).run();
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error('[seed] failed', e);
  process.exit(1);
});
