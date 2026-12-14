import { prisma } from '../../infrastructure/database/prisma';
import { normalizeBangladeshPhone } from '../../common/utils/phone';
import { generateOtpCode, hashCode } from '../../common/utils/otp';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../../common/utils/jwt';
import crypto from 'crypto';
import { DevSmsProvider } from '../../infrastructure/sms/provider';

const smsProvider = new DevSmsProvider();

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;

export class AuthService {
  static async requestOtp(phoneRaw: string, purpose: 'REGISTRATION' | 'LOGIN', ip: string) {
    const phone = normalizeBangladeshPhone(phoneRaw);
    if (!phone) throw new Error('INVALID_PHONE');

    const now = new Date();
    const recent = await prisma.otpChallenge.findFirst({
      where: { phone, purpose: purpose as any, consumedAt: null, verifiedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (recent && now.getTime() - recent.createdAt.getTime() < RESEND_COOLDOWN_MS) {
      throw new Error('RESEND_COOLDOWN');
    }
    await prisma.otpChallenge.updateMany({
      where: { phone, purpose: purpose as any, consumedAt: null, verifiedAt: null },
      data: { consumedAt: now },
    });

    const code = generateOtpCode();
    const challenge = await prisma.otpChallenge.create({
      data: {
        phone,
        codeHash: hashCode(code),
        purpose: purpose as any,
        expiresAt: new Date(now.getTime() + OTP_TTL_MS),
      },
    });

    await smsProvider.sendOtp(phone, code);
    return { challengeId: challenge.id };
  }

  static async verifyOtp(phoneRaw: string, code: string, purpose: 'REGISTRATION' | 'LOGIN') {
    const phone = normalizeBangladeshPhone(phoneRaw);
    if (!phone) throw new Error('INVALID_PHONE');

    const challenge = await prisma.otpChallenge.findFirst({
      where: { phone, purpose: purpose as any, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!challenge) throw new Error('INVALID_OTP');
    if (challenge.verifiedAt) throw new Error('INVALID_OTP');
    if (challenge.consumedAt) throw new Error('INVALID_OTP');
    if (challenge.expiresAt < new Date()) throw new Error('OTP_EXPIRED');
    if (challenge.attempts >= 5) throw new Error('OTP_ATTEMPTS_EXCEEDED');
    if (hashCode(code) !== challenge.codeHash) {
      await prisma.otpChallenge.update({ where: { id: challenge.id }, data: { attempts: challenge.attempts + 1 } });
      throw new Error('INVALID_OTP');
    }
    await prisma.otpChallenge.update({ where: { id: challenge.id }, data: { verifiedAt: new Date(), consumedAt: new Date() } });

    let user = await prisma.user.findUnique({ where: { phone } });
    if (!user) {
      user = await prisma.user.create({ data: { phone, phoneVerifiedAt: new Date(), role: 'USER' } });
    } else if (!user.phoneVerifiedAt) {
      user = await prisma.user.update({ where: { id: user.id }, data: { phoneVerifiedAt: new Date() } });
    }
    if (user.status !== 'ACTIVE') throw new Error('USER_SUSPENDED');

    const accessToken = signAccessToken({ sub: user.id, role: user.role });
    const sessionId = crypto.randomUUID();
    const refreshToken = signRefreshToken({ sub: user.id, role: user.role, sid: sessionId });
    await prisma.refreshSession.create({
      data: { id: sessionId, userId: user.id, tokenHash: hashCode(refreshToken), expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) },
    });

    return { user, accessToken, refreshToken };
  }

  static async refresh(refreshTokenRaw: string) {
    const payload = verifyRefreshToken(refreshTokenRaw);
    const session = await prisma.refreshSession.findUnique({ where: { id: payload.sid } });
    if (!session || session.revokedAt || session.expiresAt < new Date()) throw new Error('INVALID_REFRESH');
    if (session.tokenHash !== hashCode(refreshTokenRaw)) {
      await prisma.refreshSession.updateMany({ where: { userId: payload.sub }, data: { revokedAt: new Date() } });
      throw new Error('REFRESH_REUSE_DETECTED');
    }
    await prisma.refreshSession.update({ where: { id: session.id }, data: { revokedAt: new Date(), replacedBySessionId: payload.sid } });
    const newSessionId = crypto.randomUUID();
    const newRefresh = signRefreshToken({ sub: payload.sub, role: payload.role, sid: newSessionId });
    await prisma.refreshSession.create({
      data: { id: newSessionId, userId: payload.sub, tokenHash: hashCode(newRefresh), expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) },
    });
    const accessToken = signAccessToken({ sub: payload.sub, role: payload.role });
    return { accessToken, refreshToken: newRefresh };
  }

  static async logout(sessionId: string) {
    await prisma.refreshSession.updateMany({ where: { id: sessionId }, data: { revokedAt: new Date() } });
  }

  static async logoutAll(userId: string) {
    await prisma.refreshSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  static async me(userId: string) {
    return prisma.user.findUnique({ where: { id: userId }, include: { profile: true } });
  }
}
