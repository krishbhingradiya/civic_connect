import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { User, IUser } from '../models/User';
import { EmailOtpVerification } from '../models/EmailOtpVerification';
import { Department } from '../models/Department';
import { Ward } from '../models/Ward';
import { Complaint } from '../models/Complaint';
import { sendOtpEmail } from '../services/emailService';
import { env } from '../config/env';
import { logAuditAction } from '../middleware/audit';
import { invalidateUserCache } from '../middleware/auth';
import { storageService } from '../services/storage/storageService';
import { validateImageBufferSignature, MAX_IMAGE_SIZE_BYTES } from '../utils/mediaValidator';

const MAX_AVATAR_SIZE_BYTES = Math.min(5 * 1024 * 1024, MAX_IMAGE_SIZE_BYTES);
const VALID_LANGUAGES = new Set(['en', 'hi', 'gu']);

function serializeUserProfile(user: any) {
  return {
    _id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    phone: user.phone,
    department: user.departmentId,
    ward: user.wardId,
    badgeNumber: user.badgeNumber,
    avatar: user.avatar,
    institutionName: user.institutionName,
    organizationName: user.organizationName,
    adminId: user.adminId,
    username: user.username,
    designation: user.designation,
    registrationId: user.registrationId,
    address: user.address,
    city: user.city,
    pincode: user.pincode,
    preferredLanguage: user.preferredLanguage || 'en',
    isActive: user.isActive !== false,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
    isEmailVerified: user.isEmailVerified,
    isDemo: Boolean(user.isDemo),
  };
}

function generateToken(user: IUser): string {
  return jwt.sign(
    {
      userId: user._id.toString(),
      role: user.role,
      departmentId: user.departmentId?.toString(),
      isDemo: Boolean(user.isDemo),
    },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRY as any }
  );
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Dispatches a 6-digit verification OTP to the citizen's email address via Brevo
 */
export async function sendEmailOtp(req: Request, res: Response) {
  try {
    const { email, name } = req.body;

    if (!email || typeof email !== 'string' || !EMAIL_REGEX.test(email.trim())) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address.',
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    // 1. Duplicate check: Ensure email is not already registered
    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email address already exists. Please sign in.',
      });
    }

    // 2. Cooldown check: Prevent spamming OTP requests (60-second cooldown)
    const existingVerification = await EmailOtpVerification.findOne({ email: normalizedEmail });
    if (existingVerification && existingVerification.lastSentAt) {
      const elapsedMs = Date.now() - new Date(existingVerification.lastSentAt).getTime();
      const COOLDOWN_MS = 60 * 1000;
      if (elapsedMs < COOLDOWN_MS) {
        const remainingSec = Math.ceil((COOLDOWN_MS - elapsedMs) / 1000);
        return res.status(429).json({
          success: false,
          message: `Please wait ${remainingSec} second${remainingSec === 1 ? '' : 's'} before requesting a new OTP.`,
        });
      }
    }

    // 3. Cryptographically secure 6-digit OTP generation
    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpHash = await bcrypt.hash(otp, 10);

    // 4. Upsert verification record FIRST (keeping cooldown unset until actual email succeeds)
    const previousLastSentAt = existingVerification?.lastSentAt;
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    await EmailOtpVerification.findOneAndUpdate(
      { email: normalizedEmail },
      {
        otpHash,
        attempts: 0,
        verified: false,
        expiresAt,
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    // 5. Dispatch via real Email Delivery Service (Brevo / SMTP); roll back cooldown if send fails
    try {
      await sendOtpEmail({
        email: normalizedEmail,
        otp,
        name,
      });
    } catch (deliveryErr: any) {
      if (previousLastSentAt) {
        await EmailOtpVerification.updateOne(
          { email: normalizedEmail },
          { $set: { lastSentAt: previousLastSentAt } }
        ).catch(() => {});
      } else {
        await EmailOtpVerification.deleteOne({ email: normalizedEmail }).catch(() => {});
      }
      throw deliveryErr;
    }

    // Only commit the 60s resend cooldown AFTER the email is actually accepted for delivery
    await EmailOtpVerification.updateOne(
      { email: normalizedEmail },
      { $set: { lastSentAt: new Date() } }
    );

    return res.status(200).json({
      success: true,
      message: 'Verification OTP sent successfully to your email address.',
    });
  } catch (error: any) {
    console.error('❌ Failed to send email verification OTP:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to send verification email. Please try again.',
    });
  }
}

/**
 * Validates the citizen's entered 6-digit OTP against the hashed record in DB
 */
export async function verifyEmailOtp(req: Request, res: Response) {
  try {
    const { email, otp } = req.body;

    if (!email || !otp || typeof otp !== 'string') {
      return res.status(400).json({
        success: false,
        verified: false,
        message: 'Email and 6-digit OTP are required.',
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const cleanOtp = otp.trim();

    if (!/^\d{6}$/.test(cleanOtp)) {
      return res.status(400).json({
        success: false,
        verified: false,
        message: 'OTP must be exactly 6 digits.',
      });
    }

    // 1. Fetch verification record
    const record = await EmailOtpVerification.findOne({ email: normalizedEmail });
    if (!record) {
      return res.status(400).json({
        success: false,
        verified: false,
        message: 'No OTP verification request found. Please request a new OTP.',
      });
    }

    // 2. Check if expired
    if (new Date() > new Date(record.expiresAt)) {
      return res.status(400).json({
        success: false,
        verified: false,
        message: 'This OTP has expired. Please request a new OTP.',
      });
    }

    // 3. Check max attempts (limit: 5)
    if (record.attempts >= 5) {
      return res.status(429).json({
        success: false,
        verified: false,
        message: 'Maximum verification attempts exceeded. Please request a new OTP.',
      });
    }

    // 4. Compare hash
    const isMatch = await bcrypt.compare(cleanOtp, record.otpHash);
    if (!isMatch) {
      record.attempts += 1;
      await record.save();
      const remainingAttempts = Math.max(0, 5 - record.attempts);
      return res.status(400).json({
        success: false,
        verified: false,
        message: `Incorrect OTP code. ${remainingAttempts} attempt${remainingAttempts === 1 ? '' : 's'} remaining.`,
      });
    }

    // 5. Successful verification: Extend expiry to 15 mins to give ample time to complete registration form
    record.verified = true;
    record.verifiedAt = new Date();
    record.expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await record.save();

    return res.status(200).json({
      success: true,
      verified: true,
      message: 'Email verified successfully.',
    });
  } catch (error: any) {
    console.error('❌ Failed to verify email OTP:', error);
    return res.status(500).json({
      success: false,
      verified: false,
      message: error.message || 'An error occurred during verification. Please try again.',
    });
  }
}

export async function register(req: Request, res: Response) {
  try {
    const { name, email, password, phone, role } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'MISSING_FIELDS',
          message: 'Name, email, and password are required.',
        },
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    if (normalizedEmail === env.DEMO_CITIZEN_EMAIL) {
      return res.status(409).json({
        success: false,
        error: {
          code: 'DEMO_EMAIL_RESERVED',
          message: "This email belongs to the designated demo account. Please register with your personal email or click 'Try Demo Account' on the sign-in page.",
        },
      });
    }

    // Check duplicate
    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        error: {
          code: 'USER_EXISTS',
          message: 'An account with this email address already exists.',
        },
      });
    }

    // Verify that the email was actually verified via OTP within valid window
    const verification = await EmailOtpVerification.findOne({
      email: normalizedEmail,
      verified: true,
      expiresAt: { $gt: new Date() },
    });

    if (!verification) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'EMAIL_NOT_VERIFIED',
          message: 'Please verify your email address before creating your account.',
        },
      });
    }

    // Public self-registration strictly creates real non-demo citizen accounts
    const assignedRole = 'citizen';

    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password,
      phone: phone?.trim() || undefined,
      role: assignedRole,
      isDemo: false,
      isEmailVerified: true,
      isActive: true,
    });

    // Cleanup the temporary verification record upon successful account creation
    await EmailOtpVerification.deleteMany({ email: normalizedEmail });

    const token = generateToken(user);

    await logAuditAction({
      req,
      actorId: user._id,
      actorRole: user.role,
      actorName: user.name,
      action: 'USER_REGISTERED',
      entityType: 'User',
      entityId: user._id.toString(),
      details: { email: user.email, role: user.role },
    });

    res.status(201).json({
      success: true,
      message: 'Account registered successfully',
      data: {
        token,
        user: serializeUserProfile(user),
      },
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: { code: 'REGISTRATION_FAILED', message: error.message },
    });
  }
}

const DEMO_ACCOUNTS_PROVISION: Record<string, any> = {
  // Government Sector Demo Accounts (citizen demo account is strictly isolated to /api/auth/demo-login)
  'officer.rajesh@civicconnect.gov.in': {
    name: 'Rajesh Patel',
    password: 'Officer@123',
    phone: '+91 9876543211',
    role: 'field_officer',
    badgeNumber: 'FW-PWD-001',
    designation: 'PWD Senior Field Inspector',
  },
  'officer.ramesh@civicconnect.gov.in': {
    name: 'Ramesh Patel',
    password: 'Officer@123',
    phone: '+91 9876543224',
    role: 'field_officer',
    badgeNumber: 'PWD-FW-101',
    designation: 'PWD Senior Field Inspector',
  },
  'officer.suresh@civicconnect.gov.in': {
    name: 'Suresh Patel',
    password: 'Officer@123',
    phone: '+91 9876543225',
    role: 'field_officer',
    badgeNumber: 'SWM-FW-102',
    designation: 'Sanitation & Solid Waste Supervisor',
  },
  'admin@civicconnect.gov.in': {
    name: 'Suresh Sharma',
    password: 'Admin@123',
    phone: '+91 9876543212',
    role: 'municipal_admin',
    badgeNumber: 'ADM-HQ-001',
    designation: 'Municipal Operations Desk',
  },
  'superadmin@civicconnect.gov.in': {
    name: 'Super Administrator',
    password: 'Admin@123',
    phone: '+91 9876543213',
    role: 'super_admin',
    badgeNumber: 'ROOT-001',
    designation: 'State Operations Command',
  },
  // University Sector Demo Accounts
  'admin@university.edu': {
    name: 'Dr. Rahul Patel',
    password: 'University@123',
    phone: '+91 9427102900',
    role: 'university_admin',
    adminId: 'UNI-ADMIN-001',
    username: 'charusat_admin',
    designation: 'Dean of Research & Innovation',
    institutionName: 'Charusat University',
  },
  'univ.admin@nitjsr.ac.in': {
    name: 'Dr. Ramesh Kumar',
    password: 'Univ@123',
    phone: '+91 9431102901',
    role: 'university_admin',
    adminId: 'UNI-ADMIN-002',
    username: 'nitjsr_admin',
    designation: 'Dean of Academic & R&D',
    institutionName: 'National Institute of Technology Jamshedpur',
  },
  'faculty.mentor@bitmesra.ac.in': {
    name: 'Prof. Ananya Sen',
    password: 'Faculty@123',
    phone: '+91 9431102902',
    role: 'faculty_mentor',
    institutionName: 'Birla Institute of Technology Mesra',
  },
  'student.lead@iitism.ac.in': {
    name: 'Aakash Verma',
    password: 'Student@123',
    phone: '+91 9431102903',
    role: 'student_lead',
    institutionName: 'IIT (ISM) Dhanbad',
  },
  // Industry Sector Demo Accounts
  'admin@abc.com': {
    name: 'Amit Shah',
    password: 'Industry@123',
    phone: '+91 9825102900',
    role: 'industry_admin',
    adminId: 'IND-ADMIN-001',
    username: 'abc_admin',
    designation: 'Director of Technology',
    organizationName: 'ABC Technologies Pvt. Ltd.',
  },
  'industry.admin@tatasteel.com': {
    name: 'Suresh Nambiar',
    password: 'Industry@123',
    phone: '+91 9835102904',
    role: 'industry_admin',
    adminId: 'IND-ADMIN-002',
    username: 'tatasteel_admin',
    designation: 'Vice President of Technology',
    organizationName: 'Tata Steel Ltd. Urban Innovation Division',
  },
  'csr.lead@tata.com': {
    name: 'Meera Chawla',
    password: 'Industry@123',
    phone: '+91 9835102905',
    role: 'csr_lead',
    organizationName: 'Tata Community Initiatives Trust',
  },
  'partner.lead@jindalsteel.com': {
    name: 'Rohan Mittal',
    password: 'Industry@123',
    phone: '+91 9835102906',
    role: 'corporate_partner',
    adminId: 'IND-ADMIN-003',
    username: 'jindal_admin',
    designation: 'Director - Infrastructure Solutions',
    organizationName: 'Jindal Steel & Power CSR Wing',
  },
};

function isRoleCompatible(actualRole: string, expectedRole?: string): boolean {
  if (!expectedRole || typeof expectedRole !== 'string') return true;
  const target = expectedRole.trim().toLowerCase();
  if (target === 'citizen') return actualRole === 'citizen';
  if (target === 'field_worker' || target === 'field_officer') {
    return actualRole === 'field_officer' || actualRole === 'field_worker';
  }
  if (target === 'municipal_admin' || target === 'municipality') {
    return actualRole === 'municipal_admin' || actualRole === 'department_officer';
  }
  if (target === 'super_admin') return actualRole === 'super_admin';
  return actualRole === target;
}

async function ensureFieldWorkerDemoTasks(workerId: any, demoCitizenId?: any, deptId?: any, wardId?: any) {
  try {
    const existingCount = await Complaint.countDocuments({ assignedOfficerId: workerId });
    if (existingCount > 0) return;

    const reporterId = demoCitizenId || workerId;
    const demoTasks = [
      {
        complaintNumber: 'CC-DEMO-FW-001',
        title: 'Demo Task: Main Bazaar Asphalt Pothole Repair',
        description: 'Deep arterial carriageway depression reported for Field Worker demo remediation workflow.',
        category: 'pothole',
        subcategory: 'Asphalt Surface Damage',
        status: 'in_progress',
        priority: 'high',
        priorityScore: 82,
        location: {
          type: 'Point',
          coordinates: [72.9285, 22.5601],
          address: 'Main Bazaar Road, Ward 1, Anand',
        },
        departmentId: deptId,
        wardId,
        assignedOfficerId: workerId,
        reportedBy: reporterId,
        photos: ['https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?w=600&auto=format&fit=crop&q=60'],
        slaDeadline: new Date(Date.now() + 18 * 3600 * 1000),
        slaState: 'within_sla',
        workStartedAt: new Date(Date.now() - 2 * 3600 * 1000),
        latestProgressPercent: 45,
      },
      {
        complaintNumber: 'CC-DEMO-FW-002',
        title: 'Demo Task: Station Circle Stormwater Drain Inspection',
        description: 'Pre-monsoon stormwater grate silt clearance and cover inspection work order.',
        category: 'drainage',
        subcategory: 'Blocked Drainage Line',
        status: 'assigned',
        priority: 'medium',
        priorityScore: 60,
        location: {
          type: 'Point',
          coordinates: [72.9312, 22.5624],
          address: 'Station Circle, Ward 1, Anand',
        },
        departmentId: deptId,
        wardId,
        assignedOfficerId: workerId,
        reportedBy: reporterId,
        photos: ['https://images.unsplash.com/photo-1584467541268-b040f83be3fd?w=600&auto=format&fit=crop&q=60'],
        slaDeadline: new Date(Date.now() + 36 * 3600 * 1000),
        slaState: 'within_sla',
      },
    ];

    for (const task of demoTasks) {
      await Complaint.findOneAndUpdate(
        { complaintNumber: task.complaintNumber },
        { $setOnInsert: task },
        { upsert: true, new: true }
      );
    }
  } catch (err: any) {
    console.warn('⚠️ Failed seeding demo field-worker tasks:', err?.message);
  }
}

export async function login(req: Request, res: Response) {
  try {
    const { email, password, expectedRole } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        error: { code: 'INVALID_INPUT', message: 'Email/Mobile and password are required.' },
      });
    }

    const trimmedInput = String(email).trim();
    const inputLower = trimmedInput.toLowerCase();
    const lookupQuery = trimmedInput.includes('@')
      ? { email: inputLower }
      : { $or: [{ email: inputLower }, ...(trimmedInput.length >= 6 ? [{ phone: trimmedInput }] : [])] };

    let user = await User.findOne(lookupQuery)
      .select('+password')
      .populate('departmentId', 'name slug')
      .populate('wardId', 'wardNumber name zone');

    // Auto-provision staff demo accounts ONLY when ENABLE_DEMO_DATA is explicitly true (never for citizens)
    if (env.ENABLE_DEMO_DATA && !user && DEMO_ACCOUNTS_PROVISION[inputLower]) {
      const demoData = DEMO_ACCOUNTS_PROVISION[inputLower];
      user = await User.create({
        email: inputLower,
        name: demoData.name,
        password: demoData.password,
        phone: demoData.phone,
        role: demoData.role,
        adminId: demoData.adminId,
        username: demoData.username,
        designation: demoData.designation,
        institutionName: demoData.institutionName,
        organizationName: demoData.organizationName,
        isActive: true,
        isEmailVerified: true,
      });
      // Re-fetch with password select
      user = await User.findById(user._id)
        .select('+password')
        .populate('departmentId', 'name slug')
        .populate('wardId', 'wardNumber name zone');
    }

    if (!user) {
      return res.status(401).json({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email/phone or password.' },
      });
    }

    // Strictly isolate dedicated demo accounts to /api/auth/demo-login
    const reservedDemoEmails = new Set([
      env.DEMO_CITIZEN_EMAIL,
      env.DEMO_FIELD_WORKER_EMAIL,
      env.DEMO_MUNICIPALITY_EMAIL,
      env.DEMO_SUPER_ADMIN_EMAIL,
    ]);
    if (user.isDemo || reservedDemoEmails.has(user.email)) {
      return res.status(403).json({
        success: false,
        error: {
          code: 'DEMO_LOGIN_REQUIRED',
          message: 'Please use the dedicated Demo Login button for this demo account.',
        },
      });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' },
      });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        error: { code: 'ACCOUNT_DISABLED', message: 'Account is deactivated. Contact municipal admin.' },
      });
    }

    if (user.role === 'citizen' && user.isEmailVerified === false) {
      return res.status(403).json({
        success: false,
        error: {
          code: 'EMAIL_NOT_VERIFIED',
          message: 'Your email address is not verified. Please verify your email before signing in.',
        },
      });
    }

    if (!isRoleCompatible(user.role, expectedRole)) {
      return res.status(403).json({
        success: false,
        error: {
          code: 'ROLE_MISMATCH',
          message: `This account belongs to role "${user.role.replace(/_/g, ' ')}" and cannot sign in under "${String(expectedRole).replace(/_/g, ' ')}". Please choose the matching portal role.`,
        },
      });
    }

    const lastLoginAt = new Date();
    user.lastLoginAt = lastLoginAt;
    const token = generateToken(user);

    // Persist login timestamp and audit trail without blocking the response on extra Atlas RTTs
    User.updateOne({ _id: user._id }, { $set: { lastLoginAt } }).catch((err) => {
      console.warn('Failed to update lastLoginAt:', err?.message);
    });
    logAuditAction({
      req,
      actorId: user._id,
      actorRole: user.role,
      actorName: user.name,
      action: 'USER_LOGIN',
      entityType: 'User',
      entityId: user._id.toString(),
    }).catch(() => {});

    res.json({
      success: true,
      message: 'Login successful',
      data: {
        token,
        user: serializeUserProfile(user),
      },
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: { code: 'LOGIN_FAILED', message: error.message },
    });
  }
}

export async function demoLogin(req: Request, res: Response) {
  try {
    const rawRole = String(req.body?.role || 'citizen').trim().toLowerCase();

    type DemoSpec = {
      key: 'citizen' | 'field_officer' | 'municipal_admin' | 'super_admin';
      enabled: boolean;
      email: string;
      name: string;
      phone: string;
      role: 'citizen' | 'field_officer' | 'municipal_admin' | 'super_admin';
      password?: string;
      badgeNumber?: string;
      designation?: string;
    };

    const specs: Record<string, DemoSpec> = {
      citizen: {
        key: 'citizen',
        enabled: env.DEMO_CITIZEN_ENABLED,
        email: env.DEMO_CITIZEN_EMAIL,
        name: env.DEMO_CITIZEN_NAME || 'Rahul Mehta',
        phone: '+91 9825012345',
        role: 'citizen',
        password: env.DEMO_CITIZEN_PASSWORD,
      },
      field_officer: {
        key: 'field_officer',
        enabled: env.DEMO_GOV_ENABLED,
        email: env.DEMO_FIELD_WORKER_EMAIL,
        name: env.DEMO_FIELD_WORKER_NAME || 'Rajesh Patel (Field Worker Demo)',
        phone: '+91 9876543220',
        role: 'field_officer',
        badgeNumber: 'DEMO-PWD-101',
        designation: 'PWD Field Inspector (Demo)',
        password: env.DEMO_FIELD_WORKER_PASSWORD,
      },
      field_worker: {
        key: 'field_officer',
        enabled: env.DEMO_GOV_ENABLED,
        email: env.DEMO_FIELD_WORKER_EMAIL,
        name: env.DEMO_FIELD_WORKER_NAME || 'Rajesh Patel (Field Worker Demo)',
        phone: '+91 9876543220',
        role: 'field_officer',
        badgeNumber: 'DEMO-PWD-101',
        designation: 'PWD Field Inspector (Demo)',
        password: env.DEMO_FIELD_WORKER_PASSWORD,
      },
      municipal_admin: {
        key: 'municipal_admin',
        enabled: env.DEMO_GOV_ENABLED,
        email: env.DEMO_MUNICIPALITY_EMAIL,
        name: env.DEMO_MUNICIPALITY_NAME || 'Anand ULB Admin (Demo)',
        phone: '+91 9876543211',
        role: 'municipal_admin',
        badgeNumber: 'DEMO-MUN-001',
        designation: 'Municipal Control Desk (Demo)',
        password: env.DEMO_MUNICIPALITY_PASSWORD,
      },
      municipality: {
        key: 'municipal_admin',
        enabled: env.DEMO_GOV_ENABLED,
        email: env.DEMO_MUNICIPALITY_EMAIL,
        name: env.DEMO_MUNICIPALITY_NAME || 'Anand ULB Admin (Demo)',
        phone: '+91 9876543211',
        role: 'municipal_admin',
        badgeNumber: 'DEMO-MUN-001',
        designation: 'Municipal Control Desk (Demo)',
        password: env.DEMO_MUNICIPALITY_PASSWORD,
      },
      super_admin: {
        key: 'super_admin',
        enabled: env.DEMO_GOV_ENABLED,
        email: env.DEMO_SUPER_ADMIN_EMAIL,
        name: env.DEMO_SUPER_ADMIN_NAME || 'State Apex Commissioner (Demo)',
        phone: '+91 9876543210',
        role: 'super_admin',
        badgeNumber: 'DEMO-ROOT-001',
        designation: 'State Operations Command (Demo)',
        password: env.DEMO_SUPER_ADMIN_PASSWORD,
      },
    };

    const spec = specs[rawRole];
    if (!spec) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_DEMO_ROLE',
          message: 'Unsupported demo role requested. Choose Citizen, Field Worker, Municipality, or Super Admin.',
        },
      });
    }

    if (!spec.enabled) {
      return res.status(403).json({
        success: false,
        error: {
          code: 'DEMO_DISABLED',
          message: 'Demo login is currently disabled.',
        },
      });
    }

    // Lookup department & ward optionally for Field Worker demo initialization
    let demoDeptId: any = undefined;
    let demoWardId: any = undefined;
    if (spec.role === 'field_officer') {
      const [dept, ward] = await Promise.all([
        Department.findOne({ isActive: true }).select('_id').lean(),
        Ward.findOne().sort({ wardNumber: 1 }).select('_id').lean(),
      ]);
      demoDeptId = dept?._id;
      demoWardId = ward?._id;
    }

    let user = await User.findOne({ email: spec.email })
      .populate('departmentId', 'name slug icon')
      .populate('wardId', 'wardNumber name zone');

    if (!user) {
      const initialPassword = spec.password || crypto.randomBytes(24).toString('hex');
      try {
        user = await User.create({
          name: spec.name,
          email: spec.email,
          password: initialPassword,
          phone: spec.phone,
          role: spec.role,
          badgeNumber: spec.badgeNumber,
          designation: spec.designation,
          departmentId: demoDeptId,
          wardId: demoWardId,
          isDemo: true,
          isEmailVerified: true,
          isActive: true,
        });
      } catch (createErr: any) {
        if (createErr?.code !== 11000) throw createErr;
      }
      user = await User.findOne({ email: spec.email })
        .populate('departmentId', 'name slug icon')
        .populate('wardId', 'wardNumber name zone');
    }

    if (!user) {
      throw new Error('Failed to initialize isolated demo user.');
    }

    // Strictly enforce exact assigned role (never escalate)
    if (user.role !== spec.role) {
      return res.status(403).json({
        success: false,
        error: {
          code: 'DEMO_ROLE_VIOLATION',
          message: `Demo login denied: target account role does not match ${spec.role}.`,
        },
      });
    }

    const updates: Record<string, any> = {};
    if (!user.isDemo) updates.isDemo = true;
    if (user.name !== spec.name) updates.name = spec.name;
    if (!user.isEmailVerified) updates.isEmailVerified = true;
    if (!user.isActive) updates.isActive = true;
    if (spec.badgeNumber && !user.badgeNumber) updates.badgeNumber = spec.badgeNumber;
    if (spec.designation && !user.designation) updates.designation = spec.designation;
    if (demoDeptId && !user.departmentId) updates.departmentId = demoDeptId;
    if (demoWardId && !user.wardId) updates.wardId = demoWardId;
    if (Object.keys(updates).length > 0) {
      Object.assign(user, updates);
      await User.updateOne({ _id: user._id }, { $set: updates });
      user =
        (await User.findById(user._id)
          .populate('departmentId', 'name slug icon')
          .populate('wardId', 'wardNumber name zone')) || user;
    }

    if (spec.role === 'field_officer') {
      const demoCitizen = await User.findOne({ email: env.DEMO_CITIZEN_EMAIL }).select('_id').lean();
      await ensureFieldWorkerDemoTasks(user._id, demoCitizen?._id, demoDeptId, demoWardId);
    }

    const lastLoginAt = new Date();
    user.lastLoginAt = lastLoginAt;
    const token = generateToken(user);

    User.updateOne({ _id: user._id }, { $set: { lastLoginAt } }).catch(() => {});
    logAuditAction({
      req,
      actorId: user._id,
      actorRole: user.role,
      actorName: user.name,
      action: 'USER_DEMO_LOGIN',
      entityType: 'User',
      entityId: user._id.toString(),
      details: { isDemo: true, role: user.role },
    }).catch(() => {});

    return res.json({
      success: true,
      message: `${spec.role.replace(/_/g, ' ')} demo session started`,
      data: {
        token,
        user: serializeUserProfile(user),
      },
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      error: { code: 'DEMO_LOGIN_FAILED', message: error.message || 'Failed to launch demo session.' },
    });
  }
}

export async function getMe(req: Request, res: Response) {
  try {
    const user = await User.findById(req.user!._id)
      .populate('departmentId', 'name slug icon')
      .populate('wardId', 'wardNumber name zone');

    if (!user) {
      return res.status(404).json({
        success: false,
        error: { code: 'USER_NOT_FOUND', message: 'User profile not found.' },
      });
    }

    res.json({
      success: true,
      data: {
        user: serializeUserProfile(user),
      },
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: { code: 'FETCH_PROFILE_FAILED', message: error.message },
    });
  }
}

export async function updateProfile(req: Request, res: Response) {
  try {
    const {
      name,
      phone,
      address,
      city,
      pincode,
      preferredLanguage,
      removeAvatar,
    } = req.body || {};

    const user = await User.findById(req.user!._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ success: false, message: 'Full name cannot be empty' });
      }
      user.name = name.trim().slice(0, 100);
    }

    if (phone !== undefined) user.phone = String(phone).trim().slice(0, 30);
    if (address !== undefined) user.address = String(address).trim().slice(0, 300);
    if (city !== undefined) user.city = String(city).trim().slice(0, 100);
    if (pincode !== undefined) user.pincode = String(pincode).trim().slice(0, 20);
    if (typeof preferredLanguage === 'string' && VALID_LANGUAGES.has(preferredLanguage)) {
      user.preferredLanguage = preferredLanguage as 'en' | 'hi' | 'gu';
    }

    const previousAvatar = user.avatar;
    if (req.file) {
      if (req.file.size > MAX_AVATAR_SIZE_BYTES) {
        return res.status(400).json({
          success: false,
          message: 'Profile photo exceeds 5MB size limit.',
        });
      }

      const validation = validateImageBufferSignature(req.file.buffer, req.file.mimetype);
      if (!validation.valid) {
        return res.status(400).json({
          success: false,
          message: validation.reason || 'Invalid profile image file.',
        });
      }

      const uploaded = await storageService.uploadFile({
        buffer: req.file.buffer,
        originalname: req.file.originalname || `avatar-${user._id}.jpg`,
        mimetype: validation.detectedMime || req.file.mimetype,
        size: req.file.size,
      });

      user.avatar = uploaded.url;
      if (previousAvatar && previousAvatar !== uploaded.url && !previousAvatar.startsWith('/assets/')) {
        storageService.deleteFile(previousAvatar).catch(() => {});
      }
    } else if (removeAvatar === true || removeAvatar === 'true') {
      user.avatar = undefined;
      if (previousAvatar && !previousAvatar.startsWith('/assets/')) {
        storageService.deleteFile(previousAvatar).catch(() => {});
      }
    }

    await user.save();
    invalidateUserCache(user._id.toString());

    const populatedUser =
      (await User.findById(user._id)
        .populate('departmentId', 'name slug icon')
        .populate('wardId', 'wardNumber name zone')) || user;

    await logAuditAction({
      req,
      action: 'USER_UPDATE_PROFILE',
      entityType: 'User',
      entityId: user._id.toString(),
    });

    res.json({
      success: true,
      message: 'Profile updated successfully',
      data: {
        user: serializeUserProfile(populatedUser),
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
}

export async function changePassword(req: Request, res: Response) {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword || newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 6 characters long.',
      });
    }

    const user = await User.findById(req.user!._id).select('+password');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (user.isDemo) {
      return res.status(403).json({
        success: false,
        message: 'Demo account password cannot be changed.',
      });
    }

    const isMatch = await user.comparePassword(currentPassword);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: 'Current password does not match.' });
    }

    user.password = newPassword;
    await user.save();
    invalidateUserCache(user._id.toString());

    await logAuditAction({
      req,
      action: 'PASSWORD_CHANGED',
      entityType: 'User',
      entityId: user._id.toString(),
    });

    res.json({ success: true, message: 'Password changed successfully.' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
}

export async function logout(req: Request, res: Response) {
  if (req.user) {
    await logAuditAction({
      req,
      action: 'USER_LOGOUT',
      entityType: 'User',
      entityId: req.user._id.toString(),
    });
  }
  res.json({ success: true, message: 'Logged out successfully' });
}
