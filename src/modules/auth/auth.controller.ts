import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { z } from 'zod';

const otpRequestSchema = z.object({ phone: z.string(), purpose: z.enum(['REGISTRATION', 'LOGIN']) });
const otpVerifySchema = z.object({ phone: z.string(), code: z.string().length(6), purpose: z.enum(['REGISTRATION', 'LOGIN']) });

export class AuthController {
  static async requestOtp(req: Request, res: Response) {
    try {
      const { phone, purpose } = otpRequestSchema.parse(req.body);
      const ip = req.ip || '';
      const result = await AuthService.requestOtp(phone, purpose, ip);
      res.json({ success: true, message: 'OTP sent', data: result });
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message, error: { code: e.message } });
    }
  }
  static async verifyOtp(req: Request, res: Response) {
    try {
      const { phone, code, purpose } = otpVerifySchema.parse(req.body);
      const result = await AuthService.verifyOtp(phone, code, purpose);
      res.json({ success: true, message: 'Authentication successful', data: { user: result.user, accessToken: result.accessToken, refreshToken: result.refreshToken } });
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message, error: { code: e.message } });
    }
  }
  static async refresh(req: Request, res: Response) {
    try {
      const { refreshToken } = z.object({ refreshToken: z.string() }).parse(req.body);
      const result = await AuthService.refresh(refreshToken);
      res.json({ success: true, message: 'Token refreshed', data: result });
    } catch (e: any) {
      res.status(401).json({ success: false, message: e.message, error: { code: e.message } });
    }
  }
  static async logout(req: Request, res: Response) {
    try {
      const sessionId = (req as any).body?.sessionId;
      if (sessionId) await AuthService.logout(sessionId);
      res.json({ success: true, message: 'Logged out', data: {} });
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message, error: { code: e.message } });
    }
  }
  static async logoutAll(req: Request, res: Response) {
    try {
      await AuthService.logoutAll((req as any).userId);
      res.json({ success: true, message: 'Logged out from all sessions', data: {} });
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message, error: { code: e.message } });
    }
  }
  static async me(req: Request, res: Response) {
    try {
      const user = await AuthService.me((req as any).userId);
      res.json({ success: true, message: 'OK', data: { user } });
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message, error: { code: e.message } });
    }
  }
}
