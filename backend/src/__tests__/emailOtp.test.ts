import { Request, Response } from 'express';

const mockSendMail = jest.fn();
jest.mock('nodemailer', () => ({
  __esModule: true,
  default: {
    createTransport: jest.fn(() => ({
      sendMail: (...args: any[]) => mockSendMail(...args),
    })),
  },
}));

import { sendOtpEmail } from '../services/emailService';
import { User } from '../models/User';
import { EmailOtpVerification } from '../models/EmailOtpVerification';
import { sendEmailOtp } from '../controllers/authController';

function createMockRes() {
  const res: any = { statusCode: 200, payload: null };
  res.status = jest.fn((c: number) => {
    res.statusCode = c;
    return res;
  });
  res.json = jest.fn((b: any) => {
    res.payload = b;
    return res;
  });
  return res as Response & { statusCode: number; payload: any };
}

describe('Real Email OTP Delivery & Cooldown Safety', () => {
  const originalFetch = global.fetch;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv, NODE_ENV: 'test' };
    delete process.env.BREVO_API_KEY;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.SMTP_HOST;
    delete process.env.EMAIL_DEV_MOCK;
  });

  afterAll(() => {
    global.fetch = originalFetch;
    process.env = originalEnv;
  });

  it('throws clear error instead of faking dev-mock-id when no real email provider is configured', async () => {
    await expect(
      sendOtpEmail({ email: 'citizen@gmail.com', otp: '123456', name: 'Krish' })
    ).rejects.toThrow(/Email verification service is not configured/i);
  });

  it('surfaces actionable Brevo authorised_ips error and falls back to SMTP if configured', async () => {
    process.env.BREVO_API_KEY = 'xkeysib-test';
    process.env.BREVO_SENDER_EMAIL = 'civicconnect.74@gmail.com';
    process.env.SMTP_USER = 'civicconnect.74@gmail.com';
    process.env.SMTP_PASS = 'app-password-16ch';

    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({
        message:
          'We have detected you are using an unrecognised IP address 1.2.3.4. Make sure to add in https://app.brevo.com/security/authorised_ips',
        code: 'unauthorized',
      }),
    }) as any;

    mockSendMail.mockResolvedValue({ messageId: '<smtp-msg-1@gmail.com>' });

    const res = await sendOtpEmail({
      email: 'krishbhingradiya05@gmail.com',
      otp: '654321',
      name: 'Krish Bhingradiya',
    });

    expect(res.success).toBe(true);
    expect(res.provider).toBe('smtp');
    expect(mockSendMail).toHaveBeenCalledTimes(1);
  });

  it('throws descriptive Brevo authorised_ips message when Brevo rejects IP and no SMTP is configured', async () => {
    process.env.BREVO_API_KEY = 'xkeysib-test';
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({
        message: 'We have detected you are using an unrecognised IP address 2409:40c1::1.',
        code: 'unauthorized',
      }),
    }) as any;

    await expect(
      sendOtpEmail({ email: 'krishbhingradiya05@gmail.com', otp: '112233', name: 'Krish' })
    ).rejects.toThrow(/app\.brevo\.com\/security\/authorised_ips/);
  });

  it('does NOT lock user into 60s resend cooldown when email delivery fails', async () => {
    jest.spyOn(User, 'findOne').mockResolvedValue(null as any);
    jest.spyOn(EmailOtpVerification, 'findOne').mockResolvedValue(null as any);
    const upsertSpy = jest.spyOn(EmailOtpVerification, 'findOneAndUpdate').mockResolvedValue({} as any);
    const deleteSpy = jest.spyOn(EmailOtpVerification, 'deleteOne').mockResolvedValue({} as any);

    const req = {
      body: { email: 'krishbhingradiya05@gmail.com', name: 'Krish Bhingradiya' },
    } as Request;
    const res = createMockRes();

    await sendEmailOtp(req, res);

    expect(res.statusCode).toBe(500);
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    const upsertUpdate = upsertSpy.mock.calls[0][1] as any;
    expect(upsertUpdate.lastSentAt).toBeUndefined();
    expect(deleteSpy).toHaveBeenCalledWith({ email: 'krishbhingradiya05@gmail.com' });
  });
});
