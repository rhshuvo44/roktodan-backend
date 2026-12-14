import pkg from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
const { PrismaClient } = pkg as any;

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL ?? 'postgresql://localhost:5432/roktodan' });
export const prisma = new PrismaClient({ adapter });
