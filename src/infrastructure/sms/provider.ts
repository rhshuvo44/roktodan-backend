export interface SmsProvider {
  sendOtp(phone: string, code: string): Promise<void>;
}

export class DevSmsProvider implements SmsProvider {
  async sendOtp(phone: string, code: string): Promise<void> {
    if (process.env.NODE_ENV !== 'production') {
      // eslint-disable-next-line no-console
      console.log(`[DEV SMS] OTP for ${phone}: ${code}`);
    }
  }
}
