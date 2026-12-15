import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Building2,
  LogIn,
  Lock,
  Mail,
  AlertTriangle,
  ShieldCheck,
  ArrowLeft,
  ArrowRight,
  Sparkles,
  Camera,
  MapPin,
  Clock,
  CheckCircle2,
  User,
  Loader2,
  Shield,
  ChevronDown,
  HardHat,
  Landmark,
  ShieldAlert,
} from 'lucide-react';
import { apiClient, getErrorMessage } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import GovernmentCaptcha from '../../components/common/GovernmentCaptcha';

type PortalTab = 'citizen' | 'government';
type GovRoleKey = 'field_officer' | 'municipal_admin' | 'super_admin';

const GOV_ROLES: Array<{
  role: GovRoleKey;
  labelKey: string;
  fallbackLabel: string;
  demoKey: string;
  demoFallback: string;
  badgeText: string;
}> = [
  {
    role: 'field_officer',
    labelKey: 'auth.govRoleFieldWorker',
    fallbackLabel: 'Field Worker',
    demoKey: 'auth.govDemoFieldWorker',
    demoFallback: 'Field Worker Demo',
    badgeText: 'Field Inspection',
  },
  {
    role: 'municipal_admin',
    labelKey: 'auth.govRoleMunicipality',
    fallbackLabel: 'Municipality',
    demoKey: 'auth.govDemoMunicipality',
    demoFallback: 'Municipality Demo',
    badgeText: 'ULB Desk',
  },
  {
    role: 'super_admin',
    labelKey: 'auth.govRoleSuperAdmin',
    fallbackLabel: 'Super Admin',
    demoKey: 'auth.govDemoSuperAdmin',
    demoFallback: 'Super Admin Demo',
    badgeText: 'State Apex',
  },
];

interface StorySlide {
  image: string;
  stepNumber: string;
  title: string;
  subtitle: string;
  alt: string;
}

const CIVIC_STORY_SLIDES: StorySlide[] = [
  {
    image: '/assets/civic/pothole-road.jpg',
    stepNumber: 'Phase 1: Identification',
    title: 'Damaged Roads & Urban Potholes',
    subtitle: 'Citizens identify physical infrastructure defects impacting public transit and safety.',
    alt: 'Real urban asphalt road with surface defects and traffic',
  },
  {
    image: '/assets/civic/citizen-reporting.jpg',
    stepNumber: 'Phase 2: Mobile Reporting',
    title: 'Geotagged Citizen Documentation',
    subtitle: 'Fast 30-second reporting with automatic GPS coordinates, photographic proof, and voice notes.',
    alt: 'Citizen using smartphone to document civic grievance outdoors',
  },
  {
    image: '/assets/civic/sanitation-waste.jpg',
    stepNumber: 'Phase 3: Automated Routing',
    title: 'Departmental Ward Dispatch',
    subtitle: 'Spatial engine routes complaints to Nodal Officers with binding SLA time commitments.',
    alt: 'Municipal solid waste collection and civic sanitation bins',
  },
  {
    image: '/assets/civic/road-repair.jpg',
    stepNumber: 'Phase 4: Field Remediation',
    title: 'On-Site Physical Repairs',
    subtitle: 'Municipal field crews execute asphalt compaction, drainage clearing, and lighting restoration.',
    alt: 'Municipal road maintenance crew executing physical repair work',
  },
  {
    image: '/assets/civic/clean-city.jpg',
    stepNumber: 'Phase 5: Verified Resolution',
    title: 'AI & Citizen Quality Verification',
    subtitle: 'Before/after photographic audit and citizen satisfaction ratings ensure genuine completion.',
    alt: 'Clean urban avenue with restored street infrastructure',
  },
];

export default function LoginPage() {
  const { t } = useTranslation();
  const { login } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirect = searchParams.get('redirect') || '/';

  const [portalTab, setPortalTab] = useState<PortalTab>('citizen');
  const [selectedGovRole, setSelectedGovRole] = useState<GovRoleKey>('field_officer');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [captchaInput, setCaptchaInput] = useState('');
  const [isCaptchaValid, setIsCaptchaValid] = useState(false);
  const [captchaError, setCaptchaError] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [demoLoadingRole, setDemoLoadingRole] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Background Slideshow State
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentSlideIndex((prev) => (prev + 1) % CIVIC_STORY_SLIDES.length);
    }, 6500);
    return () => clearInterval(timer);
  }, []);

  const routeAfterAuth = (userRole: string) => {
    if (userRole === 'municipal_admin') {
      navigate(redirect !== '/' ? redirect : '/municipality-admin/dashboard');
    } else if (userRole === 'field_worker' || userRole === 'field_officer') {
      navigate(redirect !== '/' ? redirect : '/field-worker/dashboard');
    } else if (['department_officer', 'super_admin'].includes(userRole)) {
      navigate(redirect !== '/' ? redirect : '/admin');
    } else if (
      [
        'faculty_mentor',
        'student_lead',
        'university_admin',
        'csr_lead',
        'corporate_partner',
        'industry_admin',
      ].includes(userRole)
    ) {
      navigate('/portal-deprecated', { replace: true });
    } else {
      navigate(redirect !== '/' ? redirect : '/profile');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || demoLoadingRole) return;
    if (!email.trim() || !password) return;

    if (!isCaptchaValid) {
      setCaptchaError('Please enter the correct security captcha characters shown.');
      return;
    }
    setCaptchaError(null);

    setLoading(true);
    setError(null);

    try {
      const normalizedInput = email.trim();
      const expectedRole = portalTab === 'citizen' ? 'citizen' : selectedGovRole;
      const res = await apiClient.post('/auth/login', {
        email: normalizedInput.includes('@') ? normalizedInput.toLowerCase() : normalizedInput,
        password,
        expectedRole,
      });

      if (res.data.success && res.data.data?.token && res.data.data?.user) {
        login(res.data.data.token, res.data.data.user);
        routeAfterAuth(res.data.data.user.role);
      }
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async (role: 'citizen' | GovRoleKey = 'citizen') => {
    if (loading || demoLoadingRole) return;
    setDemoLoadingRole(role);
    setError(null);
    setCaptchaError(null);

    try {
      const res = await apiClient.post('/auth/demo-login', { role });
      if (res.data.success && res.data.data?.token && res.data.data?.user) {
        login(res.data.data.token, res.data.data.user);
        routeAfterAuth(res.data.data.user.role);
      }
    } catch (err: any) {
      setError(getErrorMessage(err));
    } finally {
      setDemoLoadingRole(null);
    }
  };

  const activeSlide = CIVIC_STORY_SLIDES[currentSlideIndex];

  return (
    <div className="min-h-screen relative flex items-center justify-center p-4 sm:p-6 lg:p-8 overflow-hidden bg-[#071a2e]">
      {/* 1. REAL-LIFE CIVIC PHOTOGRAPHY BACKGROUND ROTATION */}
      {CIVIC_STORY_SLIDES.map((slide, idx) => (
        <div
          key={slide.image}
          className={`absolute inset-0 transition-opacity duration-1000 ease-in-out ${idx === currentSlideIndex ? 'opacity-100 scale-105' : 'opacity-0 scale-100 pointer-events-none'
            }`}
          style={{
            transition: 'opacity 1.2s ease-in-out, transform 8s ease-out',
          }}
        >
          <img
            src={slide.image}
            alt={slide.alt}
            className="w-full h-full object-cover object-center"
          />
        </div>
      ))}

      {/* 2. GOVERNMENT NAVY CONTRAST OVERLAY (Accessible WCAG AAA) */}
      <div className="absolute inset-0 bg-gradient-to-t from-[#051322]/90 via-[#0a2540]/80 to-[#071a2e]/85 backdrop-blur-[3px] z-10" />

      {/* 3. SUBTLE NATIONAL TRICOLOR TOP ACCENT BAR */}
      <div className="absolute top-0 left-0 right-0 h-1.5 z-30 flex">
        <div className="bg-[#FF9933] flex-1" />
        <div className="bg-white flex-1" />
        <div className="bg-[#138808] flex-1" />
      </div>

      {/* 4. MAIN WORKSPACE CONTAINER */}
      <div className="relative z-20 w-full max-w-5xl mx-auto py-4 sm:py-6 space-y-4">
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

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        {/* Left Col (5 cols): Civic Story & Platform Trust Context */}
        <div className="hidden lg:flex lg:col-span-5 flex-col justify-between text-white space-y-6">
          <div className="space-y-3">
            <Link to="/" className="inline-flex items-center gap-3 group">
              <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-900 border border-blue-400/40 flex items-center justify-center text-white shadow-md">
                <Building2 size={26} className="text-amber-400" />
              </div>
              <div>
                <span className="font-extrabold text-2xl text-white tracking-tight">
                  {t('nav.brandName')}
                </span>
                <span className="block text-[10px] text-amber-300 font-bold uppercase tracking-wider">
                  {t('nav.brandSubtitle')}
                </span>
              </div>
            </Link>

            <p className="text-xs text-slate-300 leading-relaxed pt-2">
              {t('home.heroSubtitle')}
            </p>
          </div>

          {/* Current Story Slide Context Card */}
          <div className="bg-slate-900/80 border border-slate-700/80 p-4 rounded-xl backdrop-blur-md space-y-2 shadow-lg">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-mono font-bold text-amber-400 uppercase tracking-wider">
                {activeSlide.stepNumber}
              </span>
              <span className="text-slate-400">
                Story {currentSlideIndex + 1} of {CIVIC_STORY_SLIDES.length}
              </span>
            </div>
            <h4 className="font-bold text-sm text-white">{activeSlide.title}</h4>
            <p className="text-[11px] text-slate-300 leading-relaxed">{activeSlide.subtitle}</p>

            {/* Slide Dots */}
            <div className="flex gap-1.5 pt-2">
              {CIVIC_STORY_SLIDES.map((_, i) => (
                <button
                  key={i}
                  onClick={() => setCurrentSlideIndex(i)}
                  className={`h-1.5 rounded-full transition-all cursor-pointer ${i === currentSlideIndex ? 'w-6 bg-amber-400' : 'w-2 bg-slate-600'
                    }`}
                  aria-label={`Go to slide ${i + 1}`}
                />
              ))}
            </div>
          </div>

          {/* Trust Badges */}
          <div className="space-y-2 pt-2 text-[11px] text-slate-400 border-t border-slate-700/60">
            <div className="flex items-center gap-2 text-emerald-400">
              <ShieldCheck size={14} />
              <span>256-Bit SSL Encrypted Public Portal</span>
            </div>
            <p className="text-[10px] text-slate-400">
              SIH-2026 Problem Statement CHA-195 Prototype • Public Redressal Standard
            </p>
          </div>
        </div>

        {/* Right Col (7 cols): Official Login Form Card */}
        <div className="lg:col-span-7 sm:max-w-md lg:max-w-none w-full mx-auto">
          <div className="gov-card p-6 sm:p-8 bg-white/95 backdrop-blur-md border border-slate-200 shadow-2xl rounded-2xl space-y-5 text-slate-900">
            {/* Header */}
            <div className="border-b border-slate-100 pb-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-extrabold text-slate-900 flex items-center gap-2">
                  <LogIn size={20} className="text-blue-900" />
                  <span>{t('auth.loginTitle')}</span>
                </h2>
                <span className="text-[10px] bg-blue-50 text-blue-900 font-bold px-2 py-0.5 rounded border border-blue-200 uppercase">
                  Official Portal
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                {t('auth.loginSubtitle')}
              </p>
            </div>

            {error && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-800 text-xs flex items-center gap-2">
                <AlertTriangle size={16} className="shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-bold text-slate-800 mb-1">
                  {t('auth.emailOrPhone')} <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <input
                    type="text"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    placeholder={t('auth.emailPlaceholder')}
                    className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-700 focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-800 mb-1">
                  {t('auth.password')} <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    placeholder={t('auth.passwordPlaceholder')}
                    className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-700 focus:bg-white"
                  />
                </div>
              </div>

              {/* Portal Access Tabs: Citizen Login vs Government Login */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setPortalTab('citizen');
                    setError(null);
                  }}
                  className={`p-2.5 rounded-lg border text-center transition-all cursor-pointer flex items-center justify-center gap-2 ${
                    portalTab === 'citizen'
                      ? 'bg-blue-50 border-blue-600 text-blue-900 font-bold ring-2 ring-blue-500/20 shadow-xs'
                      : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700 font-medium'
                  }`}
                >
                  <User size={16} className={portalTab === 'citizen' ? 'text-blue-700' : 'text-slate-500'} />
                  <span className="text-xs font-bold">{t('auth.sectorCitizen')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPortalTab('government');
                    setError(null);
                  }}
                  className={`p-2.5 rounded-lg border text-center transition-all cursor-pointer flex items-center justify-center gap-2 ${
                    portalTab === 'government'
                      ? 'bg-purple-50 border-purple-600 text-purple-900 font-bold ring-2 ring-purple-500/20 shadow-xs'
                      : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700 font-medium'
                  }`}
                >
                  <Building2 size={16} className={portalTab === 'government' ? 'text-purple-700' : 'text-slate-500'} />
                  <span className="text-xs font-bold">{t('auth.sectorGovernment')}</span>
                </button>
              </div>

              {/* Restored Government Role Selection (Field Worker | Municipality | Super Admin) */}
              {portalTab === 'government' && (
                <div className="bg-slate-50/90 p-3 rounded-lg border border-slate-200 space-y-2.5 animate-in fade-in duration-150">
                  <div>
                    <label className="block font-bold text-slate-800 mb-1 text-[11px]">
                      {t('auth.roleLabel')} <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <Shield className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                      <select
                        value={selectedGovRole}
                        onChange={(e) => {
                          setSelectedGovRole(e.target.value as GovRoleKey);
                          setError(null);
                        }}
                        aria-label={t('auth.roleLabel')}
                        className="w-full pl-9 pr-8 py-2 bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-700 text-xs font-semibold appearance-none cursor-pointer"
                      >
                        {GOV_ROLES.map((opt) => (
                          <option key={opt.role} value={opt.role}>
                            {t(opt.labelKey, { defaultValue: opt.fallbackLabel })} ({opt.badgeText})
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
                    </div>
                  </div>

                  {/* 3 Selectable Role Cards */}
                  <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                    {GOV_ROLES.map((opt) => {
                      const active = selectedGovRole === opt.role;
                      const Icon =
                        opt.role === 'field_officer'
                          ? HardHat
                          : opt.role === 'municipal_admin'
                          ? Landmark
                          : ShieldAlert;
                      return (
                        <button
                          key={opt.role}
                          type="button"
                          onClick={() => {
                            setSelectedGovRole(opt.role);
                            setError(null);
                          }}
                          className={`p-2 rounded-md border text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-1 ${
                            active
                              ? 'bg-blue-900 text-white border-blue-900 font-bold shadow-xs'
                              : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-800 font-semibold'
                          }`}
                        >
                          <Icon size={14} className={active ? 'text-amber-300' : 'text-blue-800'} />
                          <span className="truncate w-full">
                            {t(opt.labelKey, { defaultValue: opt.fallbackLabel })}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <p className="text-[10.5px] text-slate-600">
                    {t('auth.govAccountHint')}
                  </p>
                </div>
              )}

              {/* REALISTIC GOVERNMENT CAPTCHA COMPONENT */}
              <GovernmentCaptcha
                value={captchaInput}
                onChange={setCaptchaInput}
                onValidChange={setIsCaptchaValid}
                error={captchaError}
              />

              <button
                type="submit"
                disabled={loading || Boolean(demoLoadingRole)}
                className="gov-button-primary w-full text-xs py-2.5 bg-blue-900 hover:bg-blue-800 shadow-md font-bold disabled:opacity-50 mt-1 cursor-pointer"
              >
                {loading ? (
                  <span className="flex items-center gap-2">
                    <Loader2 size={14} className="animate-spin" />
                    <span>{t('auth.signingIn')}</span>
                  </span>
                ) : (
                  <>
                    <LogIn size={15} />
                    <span>
                      {t('auth.signInBtn')}
                      {portalTab === 'government'
                        ? ` (${t(GOV_ROLES.find((g) => g.role === selectedGovRole)?.labelKey || '', {
                            defaultValue:
                              GOV_ROLES.find((g) => g.role === selectedGovRole)?.fallbackLabel || '',
                          })})`
                        : ''}
                    </span>
                  </>
                )}
              </button>
            </form>

            {/* Separate Isolated Demo Logins */}
            <div className="space-y-2.5 pt-3 border-t border-slate-100">
              <div className="flex items-center gap-2 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                <span className="h-px flex-1 bg-slate-200" />
                <span>
                  {portalTab === 'citizen' ? t('auth.orDivider') : t('auth.govDemoHeading')}
                </span>
                <span className="h-px flex-1 bg-slate-200" />
              </div>

              {portalTab === 'citizen' ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleDemoLogin('citizen')}
                    disabled={loading || Boolean(demoLoadingRole)}
                    className="w-full py-2.5 px-4 rounded-lg border-2 border-amber-400 bg-amber-50 hover:bg-amber-100/80 text-amber-950 font-extrabold text-xs shadow-xs transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {demoLoadingRole === 'citizen' ? (
                      <>
                        <Loader2 size={15} className="animate-spin text-amber-700" />
                        <span>{t('auth.tryDemoLoading')}</span>
                      </>
                    ) : (
                      <>
                        <Sparkles size={15} className="text-amber-600" />
                        <span>{t('auth.tryCitizenDemoBtn')}</span>
                      </>
                    )}
                  </button>
                  <p className="text-[10px] text-center text-slate-500">
                    {t('auth.tryDemoSublabel')}
                  </p>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {GOV_ROLES.map((opt) => {
                      const isSelected = selectedGovRole === opt.role;
                      const isThisLoading = demoLoadingRole === opt.role;
                      return (
                        <button
                          key={opt.role}
                          type="button"
                          onClick={() => handleDemoLogin(opt.role)}
                          disabled={loading || Boolean(demoLoadingRole)}
                          className={`py-2 px-2.5 rounded-lg border-2 font-extrabold text-[11px] shadow-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                            isSelected
                              ? 'border-amber-500 bg-amber-50 hover:bg-amber-100 text-amber-950 ring-2 ring-amber-400/30'
                              : 'border-slate-300 bg-slate-50 hover:bg-amber-50/70 hover:border-amber-400 text-slate-800'
                          }`}
                        >
                          {isThisLoading ? (
                            <Loader2 size={13} className="animate-spin text-amber-700 shrink-0" />
                          ) : (
                            <Sparkles size={13} className="text-amber-600 shrink-0" />
                          )}
                          <span className="truncate">
                            {t(opt.demoKey, { defaultValue: opt.demoFallback })}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[10px] text-center text-slate-500">
                    {t('auth.govDemoSublabel')}
                  </p>
                </>
              )}
            </div>

            <div className="text-center pt-1 text-xs text-slate-600 space-y-1.5">
              <div>
                <span>{t('auth.noAccount')} </span>
                <Link to="/register" className="text-blue-700 font-bold hover:underline">
                  {t('auth.registerHere')}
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
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
