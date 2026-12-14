import React, {useState} from 'react';
import {
  Calendar,
  Check,
  ExternalLink,
  LogIn,
  LogOut,
  Moon,
  RotateCcw,
  Smartphone,
  Sun,
  User,
} from 'lucide-react';
import {ShiftItem} from '../types';
import {PWAInstallButton} from './PWAInstallButton';

interface OperatorHubViewProps {
  mode: 'live' | 'demo';
  connectedEmail: string | null;
  operatorName: string;
  operatorCabinet: string;
  onUpdateOperator: (name: string, cabinet: string) => void;
  onSignOut: () => void;
  onGoToSignIn: () => void;
  shifts: ShiftItem[];
  isDark: boolean;
  onToggleTheme: () => void;
  onResetWorkspace: () => void;
}

export const OperatorHubView: React.FC<OperatorHubViewProps> = ({
  mode,
  connectedEmail,
  operatorName,
  operatorCabinet,
  onUpdateOperator,
  onSignOut,
  onGoToSignIn,
  shifts,
  isDark,
  onToggleTheme,
  onResetWorkspace,
}) => {
  const [nameInput, setNameInput] = useState(operatorName);
  const [cabinetInput, setCabinetInput] = useState(operatorCabinet);
  const [savedProfile, setSavedProfile] = useState(false);

  const totalShiftRevenue = shifts.reduce((sum, s) => sum + s.revenue, 0);

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim()) return;
    onUpdateOperator(nameInput.trim(), cabinetInput.trim() || 'Cabinet A');
    setSavedProfile(true);
    setTimeout(() => setSavedProfile(false), 2000);
  };

  return (
    <div className="flex-1 overflow-y-auto pb-24 lg:pb-8">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-5 space-y-6">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-white">
            Helper Apps by Rec Villaflor
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {mode === 'live'
              ? `Connected to helper-app.com · ${connectedEmail}`
              : 'Offline Demo Mode · Sign in to connect your helper-app.com account'}
          </p>
        </div>

        {/* Account Connection Status */}
        <section className="rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#646bd9]/15 text-[#646bd9] dark:text-[#848bf0] flex items-center justify-center shrink-0">
              <User className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                {mode === 'live' ? connectedEmail || 'Helper App Account' : 'Demo Workspace'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {mode === 'live'
                  ? 'Live session active via helper-app.com'
                  : 'Previewing local sample data'}
              </p>
            </div>
          </div>

          {mode === 'live' ? (
            <button
              type="button"
              onClick={onSignOut}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-[#3c4149] text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onGoToSignIn}
              className="min-h-[44px] px-4 rounded-xl bg-[#646bd9] hover:bg-[#575ec7] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
            >
              <LogIn className="w-4 h-4" />
              <span>Sign In to helper-app.com</span>
            </button>
          )}
        </section>

        {/* Local Operator Profile (Demo mode) */}
        {mode === 'demo' && (
          <section className="rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Local Operator Label
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Saved locally on your device when using offline demo mode
              </p>
            </div>

            <form onSubmit={handleSaveProfile} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Operator name"
                aria-label="Operator name"
                className="min-h-[44px] px-3.5 rounded-xl bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#646bd9]"
              />
              <input
                type="text"
                value={cabinetInput}
                onChange={(e) => setCabinetInput(e.target.value)}
                placeholder="Cabinet / Team"
                aria-label="Cabinet or team"
                className="min-h-[44px] px-3.5 rounded-xl bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#646bd9]"
              />
              <button
                type="submit"
                className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-semibold inline-flex items-center justify-center gap-2 hover:opacity-90 transition-opacity"
              >
                {savedProfile ? <Check className="w-4 h-4 text-emerald-400 dark:text-emerald-600" /> : null}
                <span>{savedProfile ? 'Saved' : 'Save Profile'}</span>
              </button>
            </form>
          </section>
        )}

        {/* Android PWA Installation Card */}
        <section className="rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] p-5 space-y-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-slate-900 dark:bg-[#2d3138] text-white flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Install as Android App
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Runs full-screen on Android with thumb-zone navigation and offline draft caching.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <PWAInstallButton />
            <a
              href="https://helper-app.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 dark:border-[#3c4149] text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#2d3138] inline-flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <span>Open helper-app.com Web</span>
              <ExternalLink className="w-4 h-4 shrink-0" />
            </a>
          </div>
        </section>

        {/* Shift & Earnings Summary */}
        <section className="rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-[#32363c] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-slate-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Shifts & Revenue
              </h2>
            </div>
            <span className="text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
              ${totalShiftRevenue.toFixed(2)}
            </span>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-[#2e3238]">
            {shifts.map((shift) => (
              <div
                key={shift.id}
                className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {shift.day} · {shift.window}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {shift.cabinet} · {shift.status}
                  </div>
                </div>
                <span className="text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 shrink-0">
                  {shift.revenue > 0 ? `$${shift.revenue.toFixed(2)}` : '—'}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Preferences */}
        <section className="rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] divide-y divide-slate-100 dark:divide-[#2e3238]">
          <button
            type="button"
            onClick={onToggleTheme}
            className="w-full min-h-[60px] px-4 sm:px-5 flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-[#2d3138] transition-colors"
          >
            <div className="flex items-center gap-3">
              {isDark ? (
                <Moon className="w-5 h-5 text-[#848bf0] shrink-0" />
              ) : (
                <Sun className="w-5 h-5 text-amber-500 shrink-0" />
              )}
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  Appearance
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {isDark ? 'Dark mode (Charcoal Helper App)' : 'Light mode (Daylight contrast)'}
                </div>
              </div>
            </div>
            <span className="text-xs font-medium text-[#646bd9] dark:text-[#848bf0]">Switch</span>
          </button>

          {mode === 'demo' && (
            <button
              type="button"
              onClick={onResetWorkspace}
              className="w-full min-h-[60px] px-4 sm:px-5 flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-[#2d3138] transition-colors"
            >
              <div className="flex items-center gap-3">
                <RotateCcw className="w-5 h-5 text-slate-500 shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    Reset Local Workspace
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Restore sample conversations, rules, and notes
                  </div>
                </div>
              </div>
              <span className="text-xs font-medium text-slate-500">Reset</span>
            </button>
          )}
        </section>
      </div>
    </div>
  );
};
