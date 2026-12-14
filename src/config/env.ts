import "dotenv/config";
import { z } from 'zod';

const envSchema = z.object({
  PORT: z.string().default('5000'),
  DATABASE_URL: z.string(),
  JWT_ACCESS_SECRET: z.string(),
  JWT_REFRESH_SECRET: z.string(),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL: z.string().default('30d'),
  OTP_TTL: z.string().default('5m'),
  OTP_MAX_ATTEMPTS: z.coerce.number().default(5),
  OTP_RESEND_COOLDOWN: z.string().default('60s'),
  SMS_PROVIDER: z.string().default('dev'),
  SMS_API_KEY: z.string().optional(),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  MOBILE_APP_SCHEME: z.string().default('roktodan'),
  NODE_ENV: z.string().default('development'),
});

export const env = envSchema.parse(process.env);
