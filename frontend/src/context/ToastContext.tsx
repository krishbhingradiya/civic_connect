import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { CheckCircle2, XCircle, AlertTriangle, Info, X } from 'lucide-react';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
}

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'danger' | 'primary';
}

interface ToastContextValue {
  showToast: (message: string, variant?: ToastVariant) => void;
  success: (message: string) => void;
  error: (message: string) => void;
  warning: (message: string) => void;
  info: (message: string) => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<{
    options: ConfirmOptions;
    resolve: (result: boolean) => void;
  } | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, variant: ToastVariant = 'info') => {
      const clean = (message || '').trim();
      if (!clean) return;
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-4), { id, message: clean, variant }]);
      setTimeout(() => {
        removeToast(id);
      }, variant === 'error' ? 6000 : 4500);
    },
    [removeToast]
  );

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise((resolve) => {
      setConfirmState({ options, resolve });
    });
  }, []);

  const handleConfirmClose = (result: boolean) => {
    if (confirmState) {
      confirmState.resolve(result);
      setConfirmState(null);
    }
  };

  useEffect(() => {
    if (!confirmState) return;
    confirmBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleConfirmClose(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [confirmState]);

  const value: ToastContextValue = {
    showToast,
    success: (m) => showToast(m, 'success'),
    error: (m) => showToast(m, 'error'),
    warning: (m) => showToast(m, 'warning'),
    info: (m) => showToast(m, 'info'),
    confirm,
  };

  return (
    <ToastContext.Provider value={value}>
      {children}

      {/* Accessible Global Toast Stack */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="fixed top-4 right-4 z-[100] flex flex-col gap-2 w-[calc(100vw-2rem)] sm:w-96 pointer-events-none"
      >
        {toasts.map((toast) => {
          const styles =
            toast.variant === 'success'
              ? 'bg-emerald-950/95 border-emerald-500 text-white'
              : toast.variant === 'error'
              ? 'bg-red-950/95 border-red-500 text-white'
              : toast.variant === 'warning'
              ? 'bg-amber-950/95 border-amber-500 text-amber-50'
              : 'bg-slate-900/95 border-blue-500 text-white';

          const Icon =
            toast.variant === 'success'
              ? CheckCircle2
              : toast.variant === 'error'
              ? XCircle
              : toast.variant === 'warning'
              ? AlertTriangle
              : Info;

          const iconColor =
            toast.variant === 'success'
              ? 'text-emerald-400'
              : toast.variant === 'error'
              ? 'text-red-400'
              : toast.variant === 'warning'
              ? 'text-amber-400'
              : 'text-blue-400';

          return (
            <div
              key={toast.id}
              role="status"
              className={`pointer-events-auto flex items-start gap-2.5 p-3.5 rounded-xl border shadow-xl backdrop-blur-md text-xs ${styles}`}
            >
              <Icon size={16} className={`${iconColor} shrink-0 mt-0.5`} />
              <p className="flex-1 leading-relaxed font-medium">{toast.message}</p>
              <button
                type="button"
                onClick={() => removeToast(toast.id)}
                className="p-0.5 text-slate-300 hover:text-white rounded cursor-pointer shrink-0"
                aria-label="Dismiss notification"
              >
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>

      {/* Accessible Confirmation Dialog */}
      {confirmState && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-dialog-title"
        >
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-[#0f2442] text-white flex items-center justify-between">
              <h3 id="confirm-dialog-title" className="font-bold text-sm">
                {confirmState.options.title}
              </h3>
              <button
                type="button"
                onClick={() => handleConfirmClose(false)}
                className="p-1 text-blue-200 hover:text-white rounded cursor-pointer"
                aria-label="Close confirmation dialog"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                {confirmState.options.message}
              </p>
              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => handleConfirmClose(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  {confirmState.options.cancelText || 'Cancel'}
                </button>
                <button
                  ref={confirmBtnRef}
                  type="button"
                  onClick={() => handleConfirmClose(true)}
                  className={`px-4 py-2 rounded-lg text-white text-xs font-bold shadow-xs cursor-pointer ${
                    confirmState.options.variant === 'danger'
                      ? 'bg-red-700 hover:bg-red-800'
                      : 'bg-blue-900 hover:bg-blue-800'
                  }`}
                >
                  {confirmState.options.confirmText || 'Confirm'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
