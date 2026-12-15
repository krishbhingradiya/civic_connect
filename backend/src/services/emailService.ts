import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import nodemailer from 'nodemailer';
import { env } from '../config/env';

interface SendOtpEmailOptions {
  email: string;
  otp: string;
  name?: string;
}

interface RuntimeEmailConfig {
  emailProvider: 'auto' | 'brevo' | 'smtp';
  brevoApiKey: string;
  brevoSenderEmail: string;
  brevoSenderName: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
  emailDevMock: boolean;
}

function readDotenvFileValues(): Record<string, string> {
  const merged: Record<string, string> = {};
  const candidates = [
    path.resolve(__dirname, '../../../.env'),
    path.resolve(__dirname, '../../.env'),
  ];
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const parsed = dotenv.parse(fs.readFileSync(filePath, 'utf8'));
        for (const [k, v] of Object.entries(parsed)) {
          if (v !== undefined && v !== '') {
            merged[k] = v;
          }
        }
      }
    } catch {
      // Ignore file read failures and fall back to process env
    }
  }
  return merged;
}

function getRuntimeEmailConfig(): RuntimeEmailConfig {
  const isTest = process.env.NODE_ENV === 'test' || env.NODE_ENV === 'test';
  const fileEnv = isTest ? {} : readDotenvFileValues();

  const pick = (key: string, fallback = ''): string => {
    const fileVal = fileEnv[key]?.trim();
    const procVal = process.env[key]?.trim();
    const base = isTest ? procVal || '' : fileVal || procVal || fallback;
    return base.replace(/,+\s*$/, '').trim();
  };

  const rawProvider = pick('EMAIL_PROVIDER', env.EMAIL_PROVIDER || 'auto').toLowerCase();
  const emailProvider: 'auto' | 'brevo' | 'smtp' =
    rawProvider === 'brevo' || rawProvider === 'smtp' ? rawProvider : 'auto';

  const smtpPortParsed = parseInt(pick('SMTP_PORT', String(env.SMTP_PORT || 587)), 10);

  return {
    emailProvider,
    brevoApiKey: pick('BREVO_API_KEY', env.BREVO_API_KEY),
    brevoSenderEmail: pick('BREVO_SENDER_EMAIL', env.BREVO_SENDER_EMAIL || 'noreply@civicconnect.gov.in'),
    brevoSenderName: pick('BREVO_SENDER_NAME', env.BREVO_SENDER_NAME || 'CivicConnect Citizen Services'),
    smtpHost: pick('SMTP_HOST', env.SMTP_HOST),
    smtpPort: Number.isFinite(smtpPortParsed) ? smtpPortParsed : 587,
    smtpSecure: pick('SMTP_SECURE', String(env.SMTP_SECURE)) === 'true',
    smtpUser: pick('SMTP_USER', env.SMTP_USER),
    smtpPass: pick('SMTP_PASS', env.SMTP_PASS),
    emailDevMock: pick('EMAIL_DEV_MOCK', String(env.EMAIL_DEV_MOCK)) === 'true',
  };
}

function buildOtpHtml(recipientName: string, otp: string): string {
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>CivicConnect Email Verification</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      margin: 0;
      padding: 0;
      background-color: #f1f5f9;
      color: #0f172a;
    }
    .container {
      max-width: 560px;
      margin: 30px auto;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      overflow: hidden;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
    }
    .tricolor {
      height: 5px;
      width: 100%;
      background: linear-gradient(to right, #FF9933 33.33%, #FFFFFF 33.33%, #FFFFFF 66.66%, #138808 66.66%);
    }
    .header {
      background-color: #0a2540;
      padding: 24px 30px;
      text-align: left;
      border-bottom: 2px solid #1e3a8a;
    }
    .header h1 {
      margin: 0;
      font-size: 20px;
      color: #ffffff;
      font-weight: 800;
      letter-spacing: 0.5px;
    }
    .header p {
      margin: 4px 0 0 0;
      font-size: 12px;
      color: #93c5fd;
      text-transform: uppercase;
      letter-spacing: 1px;
    }
    .content {
      padding: 30px;
    }
    .greeting {
      font-size: 15px;
      font-weight: 600;
      color: #1e293b;
      margin-bottom: 12px;
    }
    .message {
      font-size: 14px;
      line-height: 1.6;
      color: #334155;
      margin-bottom: 24px;
    }
    .otp-card {
      background: linear-gradient(135deg, #f8fafc 0%, #eff6ff 100%);
      border: 2px dashed #0284c7;
      border-radius: 10px;
      padding: 22px;
      text-align: center;
      margin: 24px 0;
    }
    .otp-label {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 1.5px;
      color: #475569;
      font-weight: 700;
      margin-bottom: 10px;
    }
    .otp-code {
      font-family: 'Courier New', Courier, monospace;
      font-size: 36px;
      font-weight: 900;
      letter-spacing: 10px;
      color: #0a2540;
      margin: 0;
      padding-left: 10px;
    }
    .expiry-note {
      font-size: 12px;
      color: #dc2626;
      font-weight: 600;
      margin-top: 10px;
    }
    .security-notice {
      background-color: #fffbeb;
      border-left: 4px solid #f59e0b;
      padding: 12px 16px;
      font-size: 12px;
      color: #92400e;
      border-radius: 4px;
      margin-bottom: 24px;
      line-height: 1.5;
    }
    .footer {
      background-color: #f8fafc;
      border-top: 1px solid #e2e8f0;
      padding: 20px 30px;
      font-size: 11px;
      color: #64748b;
      line-height: 1.5;
      text-align: center;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="tricolor"></div>
    <div class="header">
      <h1>CIVICCONNECT</h1>
      <p>Citizen Services &amp; Municipal Grievance Portal</p>
    </div>

    <div class="content">
      <div class="greeting">Dear ${recipientName},</div>
      <div class="message">
        Thank you for initiating Citizen registration on the CivicConnect municipal grievance resolution network. Please enter the 6-digit One-Time Password (OTP) below to verify your email address.
      </div>

      <div class="otp-card">
        <div class="otp-label">Security Verification Code</div>
        <div class="otp-code">${otp}</div>
        <div class="expiry-note">⏳ Valid for 5 minutes (single-use only)</div>
      </div>

      <div class="security-notice">
        <strong>Security Notice:</strong> Never share this verification OTP with anyone, including civic officials or support personnel. If you did not request this verification, please disregard this email.
      </div>

      <div class="message" style="margin-bottom: 0;">
        Regards,<br>
        <strong>CivicConnect Municipal Administration &amp; Public Grievance Team</strong>
      </div>
    </div>

    <div class="footer">
      This is an automated institutional notification generated by the CivicConnect Portal.<br>
      Please do not reply directly to this email.
    </div>
  </div>
</body>
</html>
  `;
}

async function sendViaBrevo(
  cfg: RuntimeEmailConfig,
  recipientEmail: string,
  recipientName: string,
  htmlContent: string
): Promise<{ success: true; messageId?: string; provider: 'brevo' }> {
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': cfg.brevoApiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender: {
        name: cfg.brevoSenderName || 'CivicConnect',
        email: cfg.brevoSenderEmail || 'noreply@civicconnect.gov.in',
      },
      to: [
        {
          email: recipientEmail,
          name: recipientName,
        },
      ],
      subject: 'CivicConnect Email Verification OTP',
      htmlContent,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as any;

  if (!response.ok) {
    const rawMsg = data?.message || data?.error || 'Failed to dispatch email via Brevo.';
    if (
      response.status === 401 &&
      (String(rawMsg).toLowerCase().includes('unrecognised ip') ||
        String(rawMsg).toLowerCase().includes('authorised_ips'))
    ) {
      throw new Error(
        `Brevo rejected this server's IP address (${rawMsg.match(/address\s+([^\s.]+)/)?.[1] || 'current IP'}). Please authorize your IP or disable IP restriction in Brevo Security (https://app.brevo.com/security/authorised_ips), or set Gmail/SMTP credentials (SMTP_USER & SMTP_PASS) in backend/.env.`
      );
    }
    throw new Error(`Brevo Email Delivery Failed (${response.status}): ${rawMsg}`);
  }

  return {
    success: true,
    messageId: data?.messageId,
    provider: 'brevo',
  };
}

async function sendViaSmtp(
  cfg: RuntimeEmailConfig,
  recipientEmail: string,
  recipientName: string,
  otp: string,
  htmlContent: string
): Promise<{ success: true; messageId?: string; provider: 'smtp' }> {
  const host = cfg.smtpHost || (cfg.smtpUser.endsWith('@gmail.com') ? 'smtp.gmail.com' : 'smtp-relay.brevo.com');
  const transporter = nodemailer.createTransport({
    host,
    port: cfg.smtpPort,
    secure: cfg.smtpSecure || cfg.smtpPort === 465,
    auth: {
      user: cfg.smtpUser,
      pass: cfg.smtpPass,
    },
  });

  const fromEmail = cfg.brevoSenderEmail || cfg.smtpUser;
  const fromName = cfg.brevoSenderName || 'CivicConnect Citizen Services';

  const info = await transporter.sendMail({
    from: `"${fromName}" <${fromEmail}>`,
    to: `"${recipientName}" <${recipientEmail}>`,
    subject: 'CivicConnect Email Verification OTP',
    text: `Dear ${recipientName}, your CivicConnect verification OTP is ${otp}. Valid for 5 minutes.`,
    html: htmlContent,
  });

  return {
    success: true,
    messageId: info.messageId,
    provider: 'smtp',
  };
}

/**
 * Sends a transactional 6-digit OTP email to a citizen's real inbox via Brevo API
 * and/or Nodemailer SMTP (Gmail App Password / Brevo SMTP Relay).
 */
export async function sendOtpEmail({
  email,
  otp,
  name,
}: SendOtpEmailOptions): Promise<{ success: boolean; messageId?: string; provider?: string }> {
  const cfg = getRuntimeEmailConfig();
  const recipientName = name?.trim() || 'Citizen';
  const recipientEmail = email.trim().toLowerCase();
  const htmlContent = buildOtpHtml(recipientName, otp);

  const hasBrevo = Boolean(cfg.brevoApiKey);
  const hasSmtp = Boolean(cfg.smtpUser && cfg.smtpPass);

  if (!hasBrevo && !hasSmtp) {
    if (cfg.emailDevMock) {
      console.warn(`⚠️ [Email Dev Mock] EMAIL_DEV_MOCK=true active; logging OTP instead of sending.`);
      console.log(`🔑 [Local Dev OTP] Verification OTP for ${recipientEmail}: ${otp}`);
      return { success: true, messageId: 'dev-mock-id', provider: 'mock' };
    }
    throw new Error(
      'Email verification service is not configured. Set BREVO_API_KEY or SMTP_USER & SMTP_PASS in backend/.env.'
    );
  }

  const errors: string[] = [];
  const attemptOrder: Array<'smtp' | 'brevo'> =
    cfg.emailProvider === 'smtp'
      ? ['smtp', 'brevo']
      : cfg.emailProvider === 'brevo'
      ? ['brevo', 'smtp']
      : hasSmtp && !hasBrevo
      ? ['smtp']
      : hasBrevo && hasSmtp
      ? ['brevo', 'smtp']
      : ['brevo'];

  for (const transport of attemptOrder) {
    if (transport === 'brevo' && hasBrevo) {
      try {
        return await sendViaBrevo(cfg, recipientEmail, recipientName, htmlContent);
      } catch (err: any) {
        console.error('❌ Brevo OTP dispatch failed:', err.message);
        errors.push(err.message);
      }
    }
    if (transport === 'smtp' && hasSmtp) {
      try {
        return await sendViaSmtp(cfg, recipientEmail, recipientName, otp, htmlContent);
      } catch (err: any) {
        console.error('❌ SMTP OTP dispatch failed:', err.message);
        errors.push(`SMTP Delivery Failed: ${err.message}`);
      }
    }
  }

  throw new Error(errors.join(' | ') || 'Failed to deliver OTP email.');
}
