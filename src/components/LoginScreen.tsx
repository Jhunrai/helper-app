import React, {useState} from 'react';
import {Eye, EyeOff, Lock, LogIn, Smartphone} from 'lucide-react';
import {PWAInstallButton} from './PWAInstallButton';

interface LoginScreenProps {
  onLogin: (email: string, password: string) => Promise<void>;
  onUseDemo: () => void;
  isLoading: boolean;
  errorMessage: string | null;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onLogin,
  onUseDemo,
  isLoading,
  errorMessage,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    await onLogin(email.trim(), password);
  };

  return (
    <div className="min-h-[100dvh] w-full flex flex-col bg-slate-50 dark:bg-[#1b1d20] text-slate-900 dark:text-slate-100">
      <header className="h-14 px-4 sm:px-6 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-[#32363c] bg-white/95 dark:bg-[#24272b] backdrop-blur-md pt-safe">
        <span className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap truncate">
          Helper Apps by Rec Villaflor
        </span>
        <PWAInstallButton compact />
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-md space-y-6">
          <div className="space-y-2 text-center sm:text-left">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[#646bd9] dark:text-[#848bf0]">
              <Smartphone className="w-4 h-4" />
              <span>Android Mobile Workspace</span>
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Helper Apps by Rec Villaflor
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Enter your <span className="font-medium text-slate-700 dark:text-slate-300">helper-app.com</span> operator email and password to load your chats, profiles, and balance.
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            className="rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] p-5 sm:p-6 space-y-4 shadow-sm"
          >
            {errorMessage && (
              <div
                role="alert"
                className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300"
              >
                {errorMessage}
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="helper-email"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Operator Email
              </label>
              <input
                id="helper-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="operator@agency.com"
                className="w-full min-h-[48px] px-3.5 rounded-xl bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#646bd9]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="helper-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="helper-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full min-h-[48px] pl-3.5 pr-12 rounded-xl bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#646bd9]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="min-h-[44px] min-w-[44px] absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading || !email.trim() || !password}
              className="w-full min-h-[48px] rounded-xl bg-[#646bd9] hover:bg-[#575ec7] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <LogIn className="w-4 h-4" />
              <span>{isLoading ? 'Signing in...' : 'Sign In'}</span>
            </button>

            <div className="flex items-center gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Credentials are verified securely on the server with helper-app.com</span>
            </div>
          </form>

          <div className="text-center">
            <button
              type="button"
              onClick={onUseDemo}
              className="min-h-[44px] px-4 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white underline underline-offset-4"
            >
              Or preview offline demo workspace
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};
