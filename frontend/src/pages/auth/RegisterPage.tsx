import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  UserPlus,
  Lock,
  Mail,
  User,
  Phone,
  AlertTriangle,
  ShieldCheck,
  CheckCircle2,
  Clock,
  RotateCw,
  X,
  Loader2,
  KeyRound,
  Sparkles,
  ArrowLeft,
  ArrowRight,
  Check,
} from 'lucide-react';
import { apiClient, getErrorMessage } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import GovernmentCaptcha from '../../components/common/GovernmentCaptcha';
import GovernmentUtilityBar from '../../components/common/GovernmentUtilityBar';
import { NationalEmblem, DigitalIndiaLogo, SwachhBharatLogo } from '../../components/common/GovernmentBrandLogos';
import { getLocalizedPersonName } from '../../utils/nameTransliterator';

export default function RegisterPage() {
  const { t, i18n } = useTranslation();
  const isEnglish = i18n.language === 'en';
  const { login } = useAuth();
  const navigate = useNavigate();

  // Form state
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [captchaInput, setCaptchaInput] = useState('');
  const [isCaptchaValid, setIsCaptchaValid] = useState(false);
  const [captchaError, setCaptchaError] = useState<string | null>(null);

  // Email verification state
  const [isEmailVerified, setIsEmailVerified] = useState(false);
  const [isOtpSending, setIsOtpSending] = useState(false);
  const [isOtpVerifying, setIsOtpVerifying] = useState(false);
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [otpModalStage, setOtpModalStage] = useState<'entry' | 'celebration'>('entry');
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [otpShake, setOtpShake] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpSuccessMessage, setOtpSuccessMessage] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [otpExpirySeconds, setOtpExpirySeconds] = useState(300); // 5 minutes

  // Account Created Emoji Celebration Modal state
  const [showAccountCreatedPopup, setShowAccountCreatedPopup] = useState(false);

  const [agreedToTerms, setAgreedToTerms] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const otpBoxRefs = useRef<Array<HTMLInputElement | null>>([]);
  const otpInput = otpDigits.join('');

  // Countdown timer for Resend Cooldown and OTP Expiry
  useEffect(() => {
    let timer: ReturnType<typeof setInterval>;
    if (showOtpModal && otpModalStage === 'entry') {
      timer = setInterval(() => {
        setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
        setOtpExpirySeconds((prev) => (prev > 0 ? prev - 1 : 0));
      }, 1000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [showOtpModal, otpModalStage]);

  // Focus first OTP box when modal opens
  useEffect(() => {
    if (showOtpModal && otpModalStage === 'entry') {
      setTimeout(() => {
        otpBoxRefs.current[0]?.focus();
      }, 120);
    }
  }, [showOtpModal, otpModalStage]);

  // Auto-navigate to portal cleanly after Account Created Emoji Celebration
  useEffect(() => {
    if (!showAccountCreatedPopup) return;
    const redirectTimer = setTimeout(() => {
      navigate('/profile');
    }, 2600);
    return () => clearTimeout(redirectTimer);
  }, [showAccountCreatedPopup, navigate]);

  const triggerOtpShake = () => {
    setOtpShake(true);
    setTimeout(() => setOtpShake(false), 420);
  };

  const handleOtpDigitChange = (index: number, rawValue: string) => {
    const cleanDigits = rawValue.replace(/\D/g, '');
    setOtpError(null);

    if (!cleanDigits) {
      const next = [...otpDigits];
      next[index] = '';
      setOtpDigits(next);
      return;
    }

    // Handle multi-digit paste or fast mobile keyboard fill inside onChange
    if (cleanDigits.length > 1) {
      const next = [...otpDigits];
      for (let i = 0; i < 6; i++) {
        if (index + i < 6 && cleanDigits[i]) {
          next[index + i] = cleanDigits[i];
        }
      }
      setOtpDigits(next);
      const nextFocus = Math.min(5, index + cleanDigits.length);
      otpBoxRefs.current[nextFocus]?.focus();
      return;
    }

    const next = [...otpDigits];
    next[index] = cleanDigits;
    setOtpDigits(next);
    if (index < 5) {
      otpBoxRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (otpDigits[index]) {
        const next = [...otpDigits];
        next[index] = '';
        setOtpDigits(next);
      } else if (index > 0) {
        const next = [...otpDigits];
        next[index - 1] = '';
        setOtpDigits(next);
        otpBoxRefs.current[index - 1]?.focus();
      }
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      otpBoxRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      otpBoxRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    const next = ['', '', '', '', '', ''];
    for (let i = 0; i < pasted.length; i++) {
      next[i] = pasted[i];
    }
    setOtpDigits(next);
    setOtpError(null);
    const focusIdx = Math.min(5, pasted.length - 1);
    otpBoxRefs.current[focusIdx]?.focus();
  };

  // Reset verification if citizen edits email address
  const handleEmailChange = (newEmail: string) => {
    setEmail(newEmail);
    if (isEmailVerified) {
      setIsEmailVerified(false);
    }
    setError(null);
  };

  // Helper to mask email for privacy display
  const maskEmail = (val: string) => {
    if (!val || !val.includes('@')) return val;
    const [local, domain] = val.split('@');
    if (local.length <= 2) return `${local[0]}***@${domain}`;
    return `${local[0]}***${local[local.length - 1]}@${domain}`;
  };

  // Send OTP
  const handleSendOtp = async () => {
    const trimmedEmail = email.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!trimmedEmail || !emailRegex.test(trimmedEmail)) {
      setError('Please enter a valid email address before requesting verification.');
      return;
    }

    setError(null);
    setOtpError(null);
    setOtpSuccessMessage(null);
    setIsOtpSending(true);

    try {
      const res = await apiClient.post('/auth/email/send-otp', {
        email: trimmedEmail,
        name: name.trim() || undefined,
      });

      if (res.data.success) {
        setOtpModalStage('entry');
        setShowOtpModal(true);
        setOtpDigits(['', '', '', '', '', '']);
        setResendCooldown(60);
        setOtpExpirySeconds(300);
        setOtpSuccessMessage(res.data.message || 'OTP sent successfully.');
      }
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setIsOtpSending(false);
    }
  };

  // Resend OTP handler
  const handleResendOtp = async () => {
    if (resendCooldown > 0 || isOtpSending) return;
    setOtpError(null);
    setOtpSuccessMessage(null);
    setIsOtpSending(true);

    try {
      const res = await apiClient.post('/auth/email/send-otp', {
        email: email.trim().toLowerCase(),
        name: name.trim() || undefined,
      });

      if (res.data.success) {
        setResendCooldown(60);
        setOtpExpirySeconds(300);
        setOtpDigits(['', '', '', '', '', '']);
        setOtpSuccessMessage('A fresh 6-digit OTP has been sent to your email.');
        setTimeout(() => otpBoxRefs.current[0]?.focus(), 80);
      }
    } catch (err: any) {
      setOtpError(getErrorMessage(err));
    } finally {
      setIsOtpSending(false);
    }
  };

  // Verify OTP handler
  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanOtp = otpInput.trim();

    if (!cleanOtp || cleanOtp.length !== 6) {
      setOtpError(t('auth.otpFillAll'));
      triggerOtpShake();
      return;
    }

    setOtpError(null);
    setIsOtpVerifying(true);

    try {
      const res = await apiClient.post('/auth/email/verify-otp', {
        email: email.trim().toLowerCase(),
        otp: cleanOtp,
      });

      if (res.data.success && res.data.verified) {
        setIsEmailVerified(true);
        setError(null);
        setOtpModalStage('celebration');
      } else {
        setOtpError(res.data.message || 'Invalid or expired OTP.');
        triggerOtpShake();
      }
    } catch (err: any) {
      setOtpError(getErrorMessage(err));
      triggerOtpShake();
    } finally {
      setIsOtpVerifying(false);
    }
  };

  // Format seconds to mm:ss
  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  // Form Submit
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !email || !password) return;

    if (!isEmailVerified) {
      setError('Please verify your email address with OTP before creating your account.');
      return;
    }

    if (!isCaptchaValid) {
      setCaptchaError('Please enter the correct security captcha characters shown.');
      return;
    }
    setCaptchaError(null);

    if (!agreedToTerms) {
      setError('Please accept the official citizen statutory declaration to proceed.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await apiClient.post('/auth/register', {
        name: name.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
        password,
        role: 'citizen',
      });

      if (res.data.success) {
        login(res.data.data.token, res.data.data.user);
        setShowAccountCreatedPopup(true);
      }
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen relative flex flex-col bg-[#071a2e] text-slate-100">
      {/* 1. Official Government Top Utility Bar */}
      <div className="relative z-40">
        <GovernmentUtilityBar showSkipLink={false} />
      </div>

      {/* 2. MAIN INSTITUTIONAL BRAND HEADER (WHITE BACKGROUND - IDENTICAL TO LANDING PAGE) */}
      <header className="bg-white border-b border-slate-200 shadow-xs relative z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 sm:py-3.5 flex items-center justify-between gap-4">
          {/* LEFT: Ashoka Lion Capital Emblem + Ministry Text */}
          <Link
            to="/"
            className="flex items-center gap-3.5 focus:outline-none focus:ring-2 focus:ring-amber-500 rounded-lg p-0.5 shrink-0"
          >
            <NationalEmblem className="h-12 sm:h-14 w-auto shrink-0" />
            <div className="flex flex-col">
              <span className="font-extrabold text-xs sm:text-[13px] text-[#0c2340] tracking-wide leading-tight">
                {isEnglish ? (
                  'GOVERNMENT OF INDIA'
                ) : (
                  <>
                    {t('common.govIndiaHindi')}{' '}
                    <span className="font-normal text-slate-400">|</span>{' '}
                    {t('common.govIndia')}
                  </>
                )}
              </span>
              <span className="text-[11px] sm:text-xs text-slate-600 font-medium leading-tight mt-0.5">
                {t('common.ministry')}
              </span>
            </div>
          </Link>

          {/* CENTER: Main CivicConnect Branding with National Tag */}
          <div className="hidden md:flex flex-col items-center text-center">
            <div className="flex items-center gap-2">
              <span className="text-2xl lg:text-3xl font-extrabold text-[#0c2b4d] tracking-tight">
                {t('nav.brandName')}
              </span>
              <span className="bg-[#fef3c7] border border-[#fde68a] text-[#92400e] font-extrabold text-[10px] lg:text-[11px] px-2 py-0.5 rounded shadow-2xs">
                {isEnglish
                  ? 'CITIZEN REGISTRATION PORTAL'
                  : i18n.language === 'gu'
                  ? 'નાગરિક નોંધણી પોર્ટલ'
                  : 'नागरिक पंजीकरण पोर्टल'}
              </span>
            </div>
            <span className="text-[11px] lg:text-xs text-slate-500 font-medium tracking-normal mt-0.5">
              {t('nav.brandSubtitle')}
            </span>
          </div>

          {/* RIGHT: Swachh Bharat Mission & Digital India Partner Logos */}
          <div className="flex items-center gap-3 lg:gap-4 shrink-0">
            <div className="hidden sm:block">
              <SwachhBharatLogo className="h-8 lg:h-9" />
            </div>
            <div className="h-8 w-px bg-slate-200 hidden lg:block" />
            <div className="hidden lg:block">
              <DigitalIndiaLogo className="h-8 lg:h-9" />
            </div>
          </div>
        </div>
      </header>

      {/* 3. NATIONAL TRICOLOR ACCENT LINE */}
      <div className="relative h-1.5 w-full z-30 flex shadow-2xs">
        <div className="bg-[#FF9933] flex-1" />
        <div className="bg-white flex-1" />
        <div className="bg-[#138808] flex-1" />
      </div>

      {/* 4. Background Photography & Government Contrast Overlay */}
      <div className="fixed inset-0 pointer-events-none z-0">
        <img
          src="/assets/civic/clean-city.jpg"
          alt="Clean urban street infrastructure"
          className="w-full h-full object-cover object-center opacity-40"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#051322]/95 via-[#0a2540]/90 to-[#071a2e]/90 backdrop-blur-[2px]" />
      </div>

      {/* 5. Main Form Container */}
      <main className="relative z-20 flex-1 flex flex-col items-center justify-center p-4 sm:p-6 lg:p-8">

        <div className="w-full max-w-lg lg:max-w-xl mx-auto space-y-3">
          {/* Back to Landing Page Button */}
          <div>
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold backdrop-blur-xs transition-all shadow-sm"
            >
              <ArrowLeft size={14} className="text-amber-300" />
              <span>{t('auth.backToHome')}</span>
            </Link>
          </div>

          {/* Official Government Form Card */}
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden text-slate-900">
            {/* Top Tricolor Ribbon on Card */}
            <div className="h-1.5 w-full flex">
              <div className="bg-[#FF9933] flex-1" />
              <div className="bg-white flex-1" />
              <div className="bg-[#138808] flex-1" />
            </div>

            <div className="p-6 sm:p-8 space-y-5">
              {/* Card Header */}
              <div className="border-b border-slate-200 pb-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5 text-[10px] font-bold text-amber-700 uppercase tracking-wider mb-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-600 inline-block" />
                      <span>Government of India • e-Governance Services</span>
                    </div>
                    <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2">
                      <UserPlus size={22} className="text-blue-900 shrink-0" />
                      <span>{t('auth.registerTitle', 'Citizen Registration Portal')}</span>
                    </h1>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      {t('auth.registerSubtitle', 'Official public account to file, track, and verify municipal civic infrastructure grievances.')}
                    </p>
                  </div>
                  <div className="shrink-0 flex flex-col items-end gap-1">
                    <span className="text-[10px] bg-blue-50 text-blue-900 font-extrabold px-2.5 py-1 rounded-full border border-blue-200 uppercase flex items-center gap-1.5 shadow-2xs">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      Citizen Account
                    </span>
                    <span className="text-[9px] text-slate-400 font-medium">Digital India</span>
                  </div>
                </div>
              </div>

              {error && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-800 text-xs flex items-center gap-2">
                  <AlertTriangle size={16} className="shrink-0 text-red-600" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4 text-xs">
                {/* 1. Full Legal Name */}
                <div>
                  <label htmlFor="fullName" className="block font-bold text-slate-800 mb-1">
                    {t('auth.fullName', 'Full Legal Name')}{' '}
                    <span className="text-slate-500 font-normal text-[11px]">(as per Govt ID / Aadhaar / Voter ID)</span>{' '}
                    <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <User className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                    <input
                      id="fullName"
                      name="name"
                      type="text"
                      autoComplete="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                      placeholder="e.g. Aarav Patel"
                      className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-700 focus:bg-white transition-colors"
                    />
                  </div>
                </div>

                {/* 2. Email Address + Verification Action */}
                <div>
                  <label htmlFor="email" className="block font-bold text-slate-800 mb-1">
                    {t('auth.email', 'Email Address')}{' '}
                    <span className="text-slate-500 font-normal text-[11px]">(for grievance notifications)</span>{' '}
                    <span className="text-red-500">*</span>
                  </label>
                  <div className="relative flex items-center">
                    <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 z-10" size={16} />
                    <input
                      id="email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => handleEmailChange(e.target.value)}
                      required
                      placeholder="e.g. rahul.mehta@example.com"
                      className={`w-full pl-10 pr-32 py-2.5 bg-slate-50 border rounded-md text-slate-900 focus:outline-none focus:bg-white transition-colors ${
                        isEmailVerified
                          ? 'border-emerald-500 bg-emerald-50/30'
                          : 'border-slate-300 focus:border-blue-700'
                      }`}
                    />
                    <div className="absolute right-1.5 top-1/2 -translate-y-1/2">
                      {isEmailVerified ? (
                        <span className="flex items-center gap-1 text-emerald-800 bg-emerald-100 border border-emerald-300 font-bold px-2.5 py-1 rounded text-[11px] animate-digit-pop">
                          <CheckCircle2 size={13} className="text-emerald-600" />
                          <span>{t('auth.govtVerified')}</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={handleSendOtp}
                          disabled={!email || isOtpSending}
                          className="px-3 py-1 bg-blue-900 hover:bg-blue-800 text-white rounded text-[11px] font-bold disabled:opacity-50 transition-colors flex items-center gap-1 shadow-sm cursor-pointer"
                        >
                          {isOtpSending ? (
                            <>
                              <Loader2 size={11} className="animate-spin" />
                              <span>{t('auth.sendingOtp')}</span>
                            </>
                          ) : (
                            <span>{t('auth.verifyWithOtpBtn')}</span>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                  {!isEmailVerified && (
                    <p className="text-[10px] text-slate-500 mt-1 flex items-center gap-1">
                      <ShieldCheck size={12} className="text-blue-900 shrink-0" />
                      <span>{t('auth.otpClickHint')}</span>
                    </p>
                  )}
                </div>

                {/* 3. Mobile Number with +91 Country Code & explicit autoComplete to prevent email autofill */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="phone" className="block font-bold text-slate-800">
                      {t('auth.phone', 'Mobile Number (for SMS & Resolution Alerts)')}{' '}
                      <span className="text-red-500">*</span>
                    </label>
                    <span className="text-[10px] text-slate-500 font-medium">10-Digit Mobile</span>
                  </div>
                  <div className="relative flex items-center">
                    <div className="absolute left-0 top-0 bottom-0 px-3 bg-slate-100 border-r border-slate-300 flex items-center gap-1.5 rounded-l-md text-slate-700 text-xs font-bold select-none z-10">
                      <span>🇮🇳</span>
                      <span>+91</span>
                    </div>
                    <input
                      id="phone"
                      name="phone"
                      type="tel"
                      autoComplete="tel"
                      inputMode="numeric"
                      maxLength={10}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      placeholder="98250 12345"
                      className="w-full pl-20 pr-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-700 focus:bg-white transition-colors"
                    />
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Official grievance ticket ID, resolution OTP, and field visits will be sent to this number.
                  </p>
                </div>

                {/* 4. Password */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="password" className="block font-bold text-slate-800">
                      {t('auth.password', 'Account Password')} <span className="text-red-500">*</span>
                    </label>
                    <span className="text-[10px] text-slate-500">Min. 6 characters</span>
                  </div>
                  <div className="relative">
                    <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                    <input
                      id="password"
                      name="new-password"
                      type="password"
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      minLength={6}
                      placeholder="••••••••"
                      className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-700 focus:bg-white transition-colors"
                    />
                  </div>
                </div>

                {/* 5. Government Security Captcha */}
                <GovernmentCaptcha
                  value={captchaInput}
                  onChange={setCaptchaInput}
                  onValidChange={setIsCaptchaValid}
                  error={captchaError}
                />

                {/* 6. Statutory Citizen Declaration */}
                <label className={`flex items-start gap-2.5 p-3 rounded-lg cursor-pointer text-[11px] leading-relaxed transition-all select-none border ${
                  agreedToTerms
                    ? 'bg-blue-50/60 border-blue-300 text-slate-800'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100/70'
                }`}>
                  <input
                    type="checkbox"
                    id="declarationCheckbox"
                    name="declarationCheckbox"
                    checked={agreedToTerms}
                    onChange={(e) => {
                      setAgreedToTerms(e.target.checked);
                      if (error) setError(null);
                    }}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-900 focus:ring-blue-900 cursor-pointer shrink-0"
                  />
                  <span>
                    I declare that I am an Indian citizen/resident and details provided are accurate for lodging municipal grievances under the Information Technology Act & Digital Personal Data Protection Act, 2023. <span className="text-red-500 font-bold">*</span>
                  </span>
                </label>

                {/* 7. Submit Button */}
                <button
                  type="submit"
                  disabled={loading || !agreedToTerms}
                  className="w-full py-3 bg-[#0a2540] hover:bg-[#071a2e] text-white rounded-lg font-bold text-xs shadow-md transition-all flex items-center justify-center gap-2 tracking-wide cursor-pointer disabled:opacity-50"
                >
                  {loading ? (
                    <span>{t('common.loading', 'Processing Registration...')}</span>
                  ) : (
                    <>
                      <ShieldCheck size={16} className="text-amber-400" />
                      <span>REGISTER CITIZEN ACCOUNT • नागरिक खाता बनाएं</span>
                    </>
                  )}
                </button>
              </form>

              {/* Already have an account */}
              <div className="text-center pt-2 text-xs text-slate-600 border-t border-slate-100 space-y-1.5">
                <div>
                  <span>{t('auth.alreadyHaveAccount', 'Already have an account?')} </span>
                  <Link to="/login" className="text-blue-900 font-bold hover:underline">
                    {t('auth.signInHere', 'Sign In to Citizen Portal →')}
                  </Link>
                </div>
                <div>
                  <Link
                    to="/"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-blue-900 transition-colors"
                  >
                    <ArrowLeft size={12} />
                    <span>{t('auth.backToHome')}</span>
                  </Link>
                </div>
              </div>

              {/* Government Portal Trust Indicators */}
              <div className="pt-3 border-t border-slate-100 grid grid-cols-3 gap-2 text-center text-[10px] text-slate-500 font-medium">
                <div className="flex items-center justify-center gap-1">
                  <Lock size={11} className="text-emerald-600" />
                  <span>256-Bit SSL Encrypted</span>
                </div>
                <div className="flex items-center justify-center gap-1">
                  <ShieldCheck size={11} className="text-blue-900" />
                  <span>MoHUA / CPGRAMS</span>
                </div>
                <div className="flex items-center justify-center gap-1">
                  <span>🇮🇳</span>
                  <span>DPDP Act 2023</span>
                </div>
              </div>
            </div>
          </div>

          {/* Official Government Footer Credit */}
          <div className="text-center mt-5 text-[11px] text-slate-400 space-y-1">
            <p>
              Designed & Hosted by National Civic Redressal Division • Ministry of Housing and Urban Affairs, Government of India
            </p>
            <p className="text-[10px] text-slate-500">
              Compliant with Guidelines for Indian Government Websites (GIGW) • Digital India Initiative
            </p>
          </div>
        </div>
      </main>

      {/* Animated OTP Verification Modal + Emoji Celebration Stage */}
      {showOtpModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200/90 w-full max-w-md overflow-hidden text-slate-900 transform transition-all animate-digit-pop">
            {/* National Tricolor Accent */}
            <div className="h-1.5 w-full flex">
              <div className="bg-[#FF9933] flex-1" />
              <div className="bg-white flex-1" />
              <div className="bg-[#138808] flex-1" />
            </div>

            {otpModalStage === 'entry' ? (
              <>
                {/* Modal Header */}
                <div className="bg-gradient-to-r from-[#0a2540] via-[#133863] to-[#0f2f54] text-white px-5 py-4 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center text-lg shadow-inner">
                      🔐
                    </div>
                    <div>
                      <h3 className="font-extrabold text-sm tracking-tight flex items-center gap-1.5">
                        <span>{t('auth.otpModalTitle')}</span>
                      </h3>
                      <p className="text-[10px] text-cyan-200 font-medium flex items-center gap-1">
                        <ShieldCheck size={11} className="text-emerald-400" />
                        <span>{t('auth.otpModalTag')}</span>
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowOtpModal(false)}
                    className="text-slate-300 hover:text-white hover:bg-white/10 p-1.5 rounded-lg transition-colors cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </div>

                {/* Modal Body */}
                <div className="p-6 space-y-5">
                  <div className="text-center space-y-1.5">
                    <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-[11px] font-semibold text-blue-900">
                      <span className="animate-bounce">📩</span>
                      <span>{t('auth.otpSentTo')}</span>
                    </div>
                    <p className="text-sm font-extrabold text-[#0a2540] font-mono tracking-tight">
                      {maskEmail(email)}
                    </p>
                  </div>

                  {otpSuccessMessage && (
                    <div className="p-2.5 bg-emerald-50/90 border border-emerald-200 rounded-xl text-[11px] text-emerald-900 text-center font-semibold flex items-center justify-center gap-1.5">
                      <span>✨</span>
                      <span>{otpSuccessMessage}</span>
                    </div>
                  )}

                  {otpError && (
                    <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-[11px] text-rose-800 flex items-center gap-2 font-semibold">
                      <AlertTriangle size={15} className="shrink-0 text-rose-600" />
                      <span>{otpError}</span>
                    </div>
                  )}

                  <form onSubmit={handleVerifyOtp} className="space-y-5">
                    <div className="space-y-2.5">
                      <label className="block text-center font-extrabold text-[10px] text-slate-600 uppercase tracking-widest">
                        {t('auth.otpEnterCodeLabel')}
                      </label>

                      {/* 6 Individual Animated Segmented OTP Boxes */}
                      <div
                        className={`flex items-center justify-center gap-2 sm:gap-2.5 ${
                          otpShake ? 'animate-otp-shake' : ''
                        }`}
                      >
                        {otpDigits.map((digit, idx) => {
                          const isFilled = Boolean(digit);
                          return (
                            <input
                              key={idx}
                              ref={(el) => {
                                otpBoxRefs.current[idx] = el;
                              }}
                              type="text"
                              inputMode="numeric"
                              autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                              maxLength={6}
                              value={digit}
                              onChange={(e) => handleOtpDigitChange(idx, e.target.value)}
                              onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                              onPaste={handleOtpPaste}
                              aria-label={`OTP digit ${idx + 1}`}
                              className={`w-11 h-13 sm:w-12 sm:h-14 text-center font-mono font-black text-xl sm:text-2xl rounded-xl border-2 transition-all duration-150 focus:outline-none ${
                                otpError
                                  ? 'border-rose-400 bg-rose-50/50 text-rose-900 focus:border-rose-600 focus:ring-4 focus:ring-rose-500/20'
                                  : isFilled
                                  ? 'border-emerald-500 bg-gradient-to-b from-emerald-50 to-white text-[#0a2540] shadow-sm scale-[1.03] animate-digit-pop focus:border-blue-700 focus:ring-4 focus:ring-blue-600/20'
                                  : 'border-slate-300 bg-slate-50 text-slate-900 focus:border-[#0a2540] focus:bg-white focus:scale-105 focus:shadow-md focus:ring-4 focus:ring-blue-900/15'
                              }`}
                            />
                          );
                        })}
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={isOtpVerifying || otpInput.length !== 6}
                      className={`w-full py-3 rounded-xl font-extrabold text-xs shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer ${
                        otpInput.length === 6 && !isOtpVerifying
                          ? 'bg-gradient-to-r from-[#0a2540] via-[#123c69] to-[#0f766e] hover:brightness-110 text-white shadow-lg scale-[1.01]'
                          : 'bg-slate-200 text-slate-500 disabled:cursor-not-allowed'
                      }`}
                    >
                      {isOtpVerifying ? (
                        <>
                          <Loader2 size={15} className="animate-spin" />
                          <span>{t('auth.otpVerifying')}</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck size={16} className="text-amber-300" />
                          <span>{t('auth.otpVerifyBtn')}</span>
                        </>
                      )}
                    </button>
                  </form>

                  {/* Circular Countdown Progress + Resend */}
                  <div className="border-t border-slate-100 pt-4 space-y-2.5 text-center text-xs">
                    <div className="inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-full bg-slate-50 border border-slate-200 text-[11px]">
                      <svg className="w-4 h-4 -rotate-90" viewBox="0 0 24 24">
                        <circle
                          cx="12"
                          cy="12"
                          r="9"
                          stroke="#e2e8f0"
                          strokeWidth="3"
                          fill="none"
                        />
                        <circle
                          cx="12"
                          cy="12"
                          r="9"
                          stroke={otpExpirySeconds < 60 ? '#dc2626' : '#0284c7'}
                          strokeWidth="3"
                          fill="none"
                          strokeDasharray={56.5}
                          strokeDashoffset={56.5 * (1 - otpExpirySeconds / 300)}
                          strokeLinecap="round"
                        />
                      </svg>
                      <span className="text-slate-600 font-medium">
                        {t('auth.otpExpiresIn')}{' '}
                        <strong
                          className={`font-mono ${
                            otpExpirySeconds < 60 ? 'text-rose-600' : 'text-[#0a2540]'
                          }`}
                        >
                          {formatTime(otpExpirySeconds)}
                        </strong>
                      </span>
                    </div>

                    <div className="text-[11px] text-slate-600">
                      <span>{t('auth.otpDidntReceive')} </span>
                      {resendCooldown > 0 ? (
                        <span className="text-slate-400 font-semibold">
                          {t('auth.otpResendIn', { sec: resendCooldown })}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={handleResendOtp}
                          disabled={isOtpSending}
                          className="text-blue-900 font-extrabold hover:underline cursor-pointer inline-flex items-center gap-1"
                        >
                          <RotateCw size={11} className={isOtpSending ? 'animate-spin' : ''} />
                          <span>{t('auth.otpResendBtn')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              /* Stage 2: Emoji Celebration Popup Right After OTP Verification */
              <div className="p-7 text-center space-y-5 relative overflow-hidden bg-gradient-to-b from-emerald-50/70 via-white to-blue-50/50">
                <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-around text-2xl opacity-85">
                  <span className="animate-confetti-float" style={{ animationDelay: '0s' }}>🎉</span>
                  <span className="animate-confetti-float" style={{ animationDelay: '0.35s' }}>✨</span>
                  <span className="animate-confetti-float" style={{ animationDelay: '0.7s' }}>🛡️</span>
                  <span className="animate-confetti-float" style={{ animationDelay: '1.05s' }}>🎊</span>
                </div>

                <div className="relative mx-auto w-20 h-20 rounded-full bg-gradient-to-br from-emerald-400 to-teal-600 flex items-center justify-center shadow-xl border-4 border-white animate-emoji-pop">
                  <span className="text-4xl" role="img" aria-label="Verified">
                    ✅
                  </span>
                </div>

                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 border border-emerald-300 text-emerald-900 text-[11px] font-extrabold">
                    <Check size={12} strokeWidth={3} />
                    <span>{t('auth.govtVerified')}</span>
                    <span>🥳</span>
                  </div>
                  <h3 className="text-xl font-black text-[#0a2540] tracking-tight pt-1">
                    {t('auth.otpEmojiTitle')} 🎉
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed max-w-xs mx-auto">
                    {t('auth.otpEmojiSub', { email: maskEmail(email) })}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowOtpModal(false)}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-[#0a2540] hover:brightness-110 text-white font-extrabold text-xs shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>{t('auth.otpEmojiContinue')}</span>
                  <span>🚀</span>
                  <ArrowRight size={15} />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Celebratory Emoji Popup After Citizen Account Created */}
      {showAccountCreatedPopup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden text-slate-900 animate-digit-pop relative">
            <div className="h-1.5 w-full flex">
              <div className="bg-[#FF9933] flex-1" />
              <div className="bg-white flex-1" />
              <div className="bg-[#138808] flex-1" />
            </div>

            <div className="p-8 text-center space-y-5 relative overflow-hidden bg-gradient-to-b from-amber-50/60 via-white to-emerald-50/50">
              <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-around text-2xl">
                <span className="animate-confetti-float" style={{ animationDelay: '0s' }}>🎉</span>
                <span className="animate-confetti-float" style={{ animationDelay: '0.25s' }}>🇮🇳</span>
                <span className="animate-confetti-float" style={{ animationDelay: '0.55s' }}>✨</span>
                <span className="animate-confetti-float" style={{ animationDelay: '0.85s' }}>🙌</span>
                <span className="animate-confetti-float" style={{ animationDelay: '1.15s' }}>🎊</span>
              </div>

              <div className="mx-auto w-24 h-24 rounded-full bg-gradient-to-br from-[#0a2540] via-blue-700 to-emerald-600 flex items-center justify-center shadow-xl border-4 border-white animate-emoji-pop">
                <span className="text-5xl" role="img" aria-label="Celebration">
                  🏛️
                </span>
              </div>

              <div className="space-y-2">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 border border-emerald-300 text-emerald-900 text-[11px] font-extrabold">
                  <Sparkles size={12} className="text-amber-600" />
                  <span>{t('auth.govtVerified')}</span>
                  <span>✅</span>
                </div>
                <h2 className="text-2xl font-black text-[#0a2540] tracking-tight">
                  {t('auth.accountEmojiTitle')} 🥳
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  {t('auth.accountEmojiSub', {
                    name: getLocalizedPersonName(name, i18n.language || 'en') || name,
                  })}
                </p>
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => navigate('/profile')}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-[#0a2540] to-emerald-700 hover:brightness-110 text-white font-extrabold text-xs shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>{t('auth.accountEmojiContinue')}</span>
                  <span>🚀</span>
                  <ArrowRight size={15} />
                </button>
                <p className="text-[11px] text-slate-500 font-medium">
                  {t('auth.accountEmojiAuto')}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
