import React from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { ShieldAlert, Home, LogIn, LogOut, Building2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export default function PortalDeprecatedNotice() {
  const { user, isAuthenticated, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const handleSwitchAccount = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-center items-center p-4 sm:p-6">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-lg overflow-hidden">
        <div className="h-1.5 w-full flex">
          <div className="flex-1 bg-[#FF9933]" />
          <div className="flex-1 bg-white" />
          <div className="flex-1 bg-[#138808]" />
        </div>

        <div className="p-6 sm:p-8 space-y-5 text-center">
          <div className="w-14 h-14 mx-auto rounded-full bg-amber-100 text-amber-800 border border-amber-300 flex items-center justify-center">
            <ShieldAlert size={28} />
          </div>

          <div className="space-y-1.5">
            <span className="inline-block text-[10px] font-mono font-bold uppercase tracking-wider px-2.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200">
              Portal Scope Notice
            </span>
            <h1 className="text-xl font-extrabold text-slate-900">
              External Collaboration Portal Retired
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Academic (University / Faculty / Student Lead) and Corporate (Industry / CSR / Partner) portals are deprecated in this CivicConnect release. Active operations operate exclusively on the Citizen, Municipal Administration, Field Officer, and Super Admin workflows.
            </p>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-left text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 font-semibold">Requested Path:</span>
              <span className="font-mono text-slate-800 truncate">{location.pathname}</span>
            </div>
            {isAuthenticated && user && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-semibold">Signed In Account:</span>
                  <span className="font-semibold text-slate-900 truncate">{user.email}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-semibold">Account Role:</span>
                  <span className="font-mono font-bold text-amber-800 uppercase">{user.role}</span>
                </div>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#0a2540] hover:bg-[#133b66] text-white text-xs font-bold shadow-xs transition-colors"
            >
              <Home size={14} />
              <span>Citizen Public Portal</span>
            </Link>

            {isAuthenticated ? (
              <button
                type="button"
                onClick={handleSwitchAccount}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold cursor-pointer"
              >
                <LogOut size={14} />
                <span>Sign Out & Switch Role</span>
              </button>
            ) : (
              <Link
                to="/login"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold"
              >
                <LogIn size={14} />
                <span>Sign In</span>
              </Link>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
            <Building2 size={13} />
            <span>CivicConnect Municipal Grievance Redressal Platform</span>
          </div>
        </div>
      </div>
    </div>
  );
}
