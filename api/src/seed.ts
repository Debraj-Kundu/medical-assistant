import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { Seeder } from './seed.service';

async function main() {
  const prisma = new PrismaClient();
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
