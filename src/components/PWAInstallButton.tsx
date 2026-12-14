import React, {useState} from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  MoreVertical,
  Rocket,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({compact = false}) => {
  const {isInstallable, isInstalled, isIOS, isInIframe, isPreviewHost, install} =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);

  if (isInstalled) {
    if (compact) return null;
    return (
      <div className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
        <Check className="w-4 h-4" />
        <span className="whitespace-nowrap">Installed as Android/Web App</span>
      </div>
    );
  }

  const handleTrigger = async () => {
    if (isInstallable) {
      const ok = await install();
      if (!ok) setShowGuide(true);
    } else {
      setShowGuide(true);
    }
  };

  const currentUrl = typeof window !== 'undefined' ? window.location.href : '';

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(currentUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleTrigger}
        className={
          compact
            ? 'min-h-[44px] px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0'
            : 'min-h-[44px] w-full px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all whitespace-nowrap'
        }
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>{compact ? 'Install App' : 'Install Android App'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border-t sm:border border-slate-200 dark:border-slate-800 p-6 pb-safe shadow-xl max-h-[90dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mb-4 sm:hidden" />

            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-slate-900 dark:bg-slate-800 text-white flex items-center justify-center shrink-0">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    Install Helper Apps by Rec Villaflor
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isPreviewHost
                      ? 'Preview link ito kaya may extra step sa Android Chrome'
                      : 'Add to your phone Home Screen as a standalone app'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install guide"
                className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-5 space-y-4 text-sm text-slate-700 dark:text-slate-300">
              {isInIframe && (
                <div className="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 space-y-3">
                  <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                    Naka-embed ito sa preview frame. Buksan muna ito sa sariling Google Chrome tab:
                  </p>
                  <div className="flex items-center gap-2">
                    <a
                      href={currentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <span>Open in Chrome Tab</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={handleCopyUrl}
                      className="min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      {copied ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copied ? 'Copied' : 'Copy Link'}</span>
                    </button>
                  </div>
                </div>
              )}

              {isPreviewHost && (
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                  <strong>Bakit ayaw mag-Install sa preview link?</strong> Ang mga{' '}
                  <span className="font-mono">ais-dev / ais-pre</span> links ay may AI Studio login
                  gate, kaya naba-block ang Android WebAPK installer ng Chrome.
                </div>
              )}

              {isIOS ? (
                <div className="space-y-3">
                  <div className="flex items-start gap-3">
                    <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 pt-0.5">
                      01
                    </span>
                    <p>
                      I-tap ang{' '}
                      <strong className="inline-flex items-center gap-1 font-semibold text-slate-900 dark:text-white">
                        <Share className="w-3.5 h-3.5" /> Share
                      </strong>{' '}
                      sa Safari sa ibaba ng screen.
                    </p>
                  </div>
                  <div className="flex items-start gap-3">
                    <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 pt-0.5">
                      02
                    </span>
                    <p>
                      Piliin ang{' '}
                      <strong className="font-semibold text-slate-900 dark:text-white">
                        Add to Home Screen
                      </strong>
                      , tapos i-tap ang{' '}
                      <strong className="font-semibold text-slate-900 dark:text-white">Add</strong>.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-start gap-3">
                    <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 pt-0.5">
                      01
                    </span>
                    <p>
                      <strong className="font-semibold text-slate-900 dark:text-white">
                        Gagana agad ngayon (Preview Link):
                      </strong>{' '}
                      Sa Google Chrome, i-tap ang{' '}
                      <strong className="inline-flex items-center gap-0.5 font-semibold text-slate-900 dark:text-white">
                        <MoreVertical className="w-3.5 h-3.5" /> Menu
                      </strong>{' '}
                      →{' '}
                      <strong className="font-semibold text-slate-900 dark:text-white">
                        Add to Home screen
                      </strong>{' '}
                      → piliin ang{' '}
                      <strong className="font-semibold text-slate-900 dark:text-white">
                        Create shortcut
                      </strong>{' '}
                      (huwag &ldquo;Install&rdquo;).
                    </p>
                  </div>
                  <div className="flex items-start gap-3">
                    <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 pt-0.5">
                      02
                    </span>
                    <p>
                      <strong className="font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1">
                        <Rocket className="w-3.5 h-3.5" /> Full Android App Install:
                      </strong>{' '}
                      I-click ang <strong className="font-semibold">Deploy</strong> sa AI Studio
                      para makagawa ng public URL na walang login gate, tapos buksan ang deployed
                      link sa Chrome at i-tap ang{' '}
                      <strong className="font-semibold">Install App</strong>.
                    </p>
                  </div>
                  <div className="flex items-start gap-3">
                    <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 pt-0.5">
                      03
                    </span>
                    <p>
                      <strong className="font-semibold text-slate-900 dark:text-white">
                        Kung na-install mo na ang dating version:
                      </strong>{' '}
                      Hindi papayag ang Chrome mag-install ulit hanggang naka-install pa ang luma.
                      I-uninstall muna ang lumang icon sa Home Screen (o buksan na lang ito diretso —
                      kusang mag-a-update ang app).
                    </p>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-6 w-full min-h-[44px] rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium text-sm hover:opacity-90 transition-opacity"
            >
              OK
            </button>
          </div>
        </div>
      )}
    </>
  );
};
