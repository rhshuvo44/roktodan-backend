import crypto from 'crypto';

export function generateOtpCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

export function hashCode(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex');
}

export function verifyCode(code: string, hash: string): boolean {
  return hashCode(code) === hash;
}
