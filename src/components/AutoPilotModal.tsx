import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Crown,
  FileSpreadsheet,
  Flame,
  History,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  AccountAutoPilotSettings,
  AssignedProfile,
  AutoPilotConfig,
  AutoPilotLogItem,
  AutoPilotPendingReply,
  ChatMode,
  Conversation,
  ProfileMode,
} from '../types';
import {GeminiApiStatus} from '../services/helperApi';

interface AutoPilotModalProps {
  open: boolean;
  config: AutoPilotConfig;
  profiles: AssignedProfile[];
  conversations: Conversation[];
  logs: AutoPilotLogItem[];
  busy: boolean;
  statusText: string | null;
  pendingReply?: AutoPilotPendingReply | null;
  drafts?: Record<string, string>;
  geminiStatus?: GeminiApiStatus | null;
  errorNotification?: string | null;
  onClose: () => void;
  onUpdateConfig: (patch: Partial<AutoPilotConfig>) => void;
  onUpdateProfilePersona?: (profileId: string, patch: Partial<AssignedProfile>) => void;
  tuSyncLoading?: boolean;
  onSyncTuProfiles?: () => Promise<void> | void;
  onCancelPending?: () => void;
  onApproveDraft?: (conversationId: string) => void;
  onDiscardDraft?: (conversationId: string) => void;
  onRefreshGeminiStatus?: () => void;
  onDismissError?: () => void;
  onRunNow: () => void;
  onClearLogs: () => void;
  onOpenConversation: (conversationId: string) => void;
  onOpenReport?: () => void;
}

const CHAT_MODE_OPTIONS: {value: ChatMode; label: string}[] = [
  {value: 'auto', label: 'Auto (Adaptive)'},
  {value: 'friendly', label: 'Friendly'},
  {value: 'casual', label: 'Casual'},
  {value: 'romantic', label: 'Romantic'},
  {value: 'playful', label: 'Playful'},
  {value: 'flirty', label: 'Flirty'},
  {value: 'professional', label: 'Professional'},
  {value: 'formal', label: 'Formal'},
  {value: 'funny', label: 'Funny'},
  {value: 'supportive', label: 'Supportive'},
];

type DashboardTab = 'controls' | 'preview' | 'logs';

export const AutoPilotModal: React.FC<AutoPilotModalProps> = ({
  open,
  config,
  profiles,
  conversations,
  logs,
  busy,
  statusText,
  pendingReply,
  drafts = {},
  geminiStatus,
  errorNotification,
  onClose,
  onUpdateConfig,
  onUpdateProfilePersona,
  tuSyncLoading = false,
  onSyncTuProfiles,
  onCancelPending,
  onApproveDraft,
  onDiscardDraft,
  onRefreshGeminiStatus,
  onDismissError,
  onRunNow,
  onClearLogs,
  onOpenConversation,
  onOpenReport,
}) => {
  const [activeTab, setActiveTab] = useState<DashboardTab>('controls');
  const [inspectedProfileId, setInspectedProfileId] = useState<string>(
    config.profileId !== 'all' ? config.profileId : profiles[0]?.id || ''
  );
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!open) return;
    if (config.profileId !== 'all') {
      setInspectedProfileId(config.profileId);
    } else if (!inspectedProfileId && profiles[0]?.id) {
      setInspectedProfileId(profiles[0].id);
    }
  }, [open, config.profileId, profiles, inspectedProfileId]);

  useEffect(() => {
    if (!open || !pendingReply) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 200);
    return () => window.clearInterval(timer);
  }, [open, pendingReply]);

  const inspectedProfile = useMemo(
    () => profiles.find((p) => p.id === inspectedProfileId) || profiles[0],
    [profiles, inspectedProfileId]
  );

  const isolatedConversations = useMemo(() => {
    const targetId = inspectedProfile?.id;
    if (!targetId) return [];
    return conversations.filter((c) => c.profileId === targetId).slice(0, 12);
  }, [conversations, inspectedProfile?.id]);

  const draftEntries = useMemo(
    () =>
      Object.entries(drafts).map(([convId, text]) => ({
        convId,
        text,
        conv: conversations.find((c) => c.id === convId),
      })),
    [drafts, conversations]
  );

  if (!open) return null;

  const getAccountCfg = (profileId: string): AccountAutoPilotSettings => ({
    enabled: config.accountSettings?.[profileId]?.enabled !== false,
    chatMode: config.accountSettings?.[profileId]?.chatMode ?? 'auto',
    mode: config.accountSettings?.[profileId]?.mode,
  });

  const updateAccountCfg = (profileId: string, patch: Partial<AccountAutoPilotSettings>) => {
    const prev = getAccountCfg(profileId);
    onUpdateConfig({
      accountSettings: {
        ...(config.accountSettings ?? {}),
        [profileId]: {...prev, ...patch},
      },
    });
  };

  const pendingRemSec = pendingReply
    ? Math.max(0, Number(((pendingReply.sendAtMs - nowMs) / 1000).toFixed(1)))
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-3xl max-h-[92dvh] rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#24272b] border-t sm:border border-slate-200 dark:border-[#373b42] shadow-2xl flex flex-col overflow-hidden pb-safe"
      >
        {/* Top Header + Start/Stop + Gemini Status */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#32363c] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                config.enabled
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                  : 'bg-slate-100 dark:bg-[#2e3238] text-slate-500 dark:text-slate-300'
              }`}
            >
              <Bot className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                  Universal AI Auto-Pilot
                </h2>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium border ${
                    geminiStatus?.configured
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      geminiStatus?.configured ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  <span>
                    {geminiStatus?.configured
                      ? `Gemini Ready (${geminiStatus.model})`
                      : 'Gemini API Key Missing'}
                  </span>
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {pendingReply
                  ? `Typing indicator active for ${pendingReply.clientName} (${pendingRemSec}s)`
                  : config.enabled
                  ? statusText || 'Active — monitoring multi-account conversations'
                  : 'Stopped — start Auto-Pilot when ready'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              role="switch"
              aria-checked={config.enabled}
              onClick={() => onUpdateConfig({enabled: !config.enabled})}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                config.enabled
                  ? 'bg-rose-600 hover:bg-rose-700 text-white'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
              }`}
            >
              {config.enabled ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Stop Auto-Pilot</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>Start Auto-Pilot</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Auto-Pilot Dashboard"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#31353b]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Dashboard Section Tabs */}
        <div className="px-5 pt-3 pb-2 border-b border-slate-200 dark:border-[#32363c] bg-slate-50/70 dark:bg-[#1e2024] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="inline-flex p-1 rounded-xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#34383e] gap-1">
            {(
              [
                {key: 'controls', label: 'Controls & Accounts'},
                {
                  key: 'preview',
                  label: `Preview & History${
                    pendingReply || draftEntries.length > 0
                      ? ` (${(pendingReply ? 1 : 0) + draftEntries.length})`
                      : ''
                  }`,
                },
                {key: 'logs', label: `Logs & API (${logs.length})`},
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                  activeTab === tab.key
                    ? 'bg-[#646bd9] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {onOpenReport && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenReport();
                }}
                className="min-h-[34px] px-3 rounded-lg bg-white dark:bg-[#2a2d32] border border-slate-200 dark:border-[#383d44] hover:bg-slate-100 dark:hover:bg-[#32363c] text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-500" />
                <span>Report</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy || Boolean(pendingReply)}
              onClick={onRunNow}
              className="min-h-[34px] px-3 rounded-lg bg-white dark:bg-[#2a2d32] border border-slate-200 dark:border-[#383d44] hover:bg-slate-100 dark:hover:bg-[#32363c] disabled:opacity-50 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5"
            >
              <Sparkles className={`w-3.5 h-3.5 text-[#646bd9] ${busy ? 'animate-spin' : ''}`} />
              <span>{busy ? 'Analyzing...' : 'Process 1 Now'}</span>
            </button>
          </div>
        </div>

        {/* Error & Escalation Notification Banner */}
        {errorNotification && (
          <div className="mx-5 mt-3 px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span className="truncate">{errorNotification}</span>
            </div>
            {onDismissError && (
              <button
                type="button"
                onClick={onDismissError}
                className="text-[11px] font-semibold underline shrink-0"
              >
                Dismiss
              </button>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {activeTab === 'controls' && (
            <>
              {/* Delivery Mode: Automatic Sending vs Manual Approval */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Response Approval Mode
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => onUpdateConfig({mode: 'auto_send'})}
                    className={`p-3 rounded-xl border text-left transition-colors ${
                      config.mode === 'auto_send'
                        ? 'bg-emerald-500/10 border-emerald-500/50 text-slate-900 dark:text-white'
                        : 'bg-slate-50 dark:bg-[#1e2024] border-slate-200 dark:border-[#34383e] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">Automatic Sending</span>
                      {config.mode === 'auto_send' && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      Shows live typing indicator during random delay ({config.minDelaySeconds ?? 2}s–
                      {config.maxDelaySeconds ?? 5}s), then sends automatically unless stopped.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => onUpdateConfig({mode: 'auto_draft'})}
                    className={`p-3 rounded-xl border text-left transition-colors ${
                      config.mode === 'auto_draft'
                        ? 'bg-[#646bd9]/12 border-[#646bd9]/50 text-slate-900 dark:text-white'
                        : 'bg-slate-50 dark:bg-[#1e2024] border-slate-200 dark:border-[#34383e] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">Manual Approval</span>
                      {config.mode === 'auto_draft' && (
                        <CheckCircle2 className="w-4 h-4 text-[#646bd9] shrink-0" />
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      Queues AI replies inside Preview &amp; composer so you approve before sending.
                    </p>
                  </button>
                </div>
              </div>

              {/* Random Delay Settings & Chat Mode Selector */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Active Profile Scope
                  </label>
                  <select
                    value={config.profileId}
                    onChange={(e) => onUpdateConfig({profileId: e.target.value})}
                    className="w-full min-h-[38px] px-2.5 rounded-lg bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-xs text-slate-900 dark:text-white focus:outline-none"
                  >
                    <option value="all">All Accounts ({profiles.length})</option>
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name.split(' ')[0]} ({p.id})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Default Chat Mode
                  </label>
                  <select
                    value={config.profileMode}
                    onChange={(e) => onUpdateConfig({profileMode: e.target.value as ProfileMode})}
                    className="w-full min-h-[38px] px-2.5 rounded-lg bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-xs text-slate-900 dark:text-white focus:outline-none"
                  >
                    {CHAT_MODE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Min Delay (sec)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={config.minDelaySeconds ?? 2}
                    onChange={(e) => {
                      const nextMin = Math.max(1, Math.min(30, Number(e.target.value) || 2));
                      const currentMax = config.maxDelaySeconds ?? 5;
                      onUpdateConfig({
                        minDelaySeconds: nextMin,
                        maxDelaySeconds: Math.max(nextMin, currentMax),
                      });
                    }}
                    className="w-full min-h-[38px] px-2.5 rounded-lg bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Max Delay (sec)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={config.maxDelaySeconds ?? 5}
                    onChange={(e) => {
                      const minVal = config.minDelaySeconds ?? 2;
                      const nextMax = Math.max(minVal, Math.min(30, Number(e.target.value) || 5));
                      onUpdateConfig({maxDelaySeconds: nextMax});
                    }}
                    className="w-full min-h-[38px] px-2.5 rounded-lg bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none"
                  />
                </div>

                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Max Chars
                  </label>
                  <select
                    value={config.charLimit}
                    onChange={(e) => onUpdateConfig({charLimit: Number(e.target.value)})}
                    className="w-full min-h-[38px] px-2.5 rounded-lg bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-xs text-slate-900 dark:text-white focus:outline-none"
                  >
                    <option value={115}>115 chars</option>
                    <option value={124}>124 chars (&lt;125)</option>
                    <option value={150}>150 chars</option>
                    <option value={180}>180 chars</option>
                  </select>
                </div>
              </div>

              {/* Independent Multi-Account Controls + Adaptive Profile Settings */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Multi-Account Controls &amp; Adaptive Profiles
                  </label>
                  <div className="flex items-center gap-2">
                    {onSyncTuProfiles && (
                      <button
                        type="button"
                        onClick={() => void onSyncTuProfiles()}
                        disabled={tuSyncLoading}
                        className="min-h-[28px] px-2.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${tuSyncLoading ? 'animate-spin' : ''}`} />
                        <span>{tuSyncLoading ? 'Syncing TU...' : 'Fetch TU from Site'}</span>
                      </button>
                    )}
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Isolated per account
                    </span>
                  </div>
                </div>

                {profiles.length > 0 && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {profiles.map((prof) => {
                        const accCfg = getAccountCfg(prof.id);
                        const isInspected = inspectedProfile?.id === prof.id;
                        return (
                          <div
                            key={prof.id}
                            className={`p-2.5 rounded-xl border transition-colors ${
                              isInspected
                                ? 'bg-[#646bd9]/10 border-[#646bd9]/40'
                                : 'bg-slate-50 dark:bg-[#1e2024] border-slate-200 dark:border-[#34383e]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setInspectedProfileId(prof.id)}
                                className="min-w-0 text-left flex-1"
                              >
                                <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                  {prof.name}
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {[prof.city, prof.country].filter(Boolean).join(', ') || `ID ${prof.id}`}
                                  {prof.preferredLanguage ? ` · ${prof.preferredLanguage}` : ''}
                                </p>
                              </button>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={accCfg.enabled}
                                onClick={() => updateAccountCfg(prof.id, {enabled: !accCfg.enabled})}
                                className={`min-h-[28px] px-2.5 rounded-lg text-[11px] font-semibold shrink-0 transition-colors ${
                                  accCfg.enabled
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-slate-200 dark:bg-[#2f333a] text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {accCfg.enabled ? 'ON' : 'OFF'}
                              </button>
                            </div>
                            <div className="mt-2 grid grid-cols-2 gap-1.5">
                              <select
                                value={accCfg.chatMode}
                                onChange={(e) =>
                                  updateAccountCfg(prof.id, {chatMode: e.target.value as ChatMode})
                                }
                                aria-label={`Chat mode for ${prof.name}`}
                                className="min-h-[30px] px-2 rounded-lg bg-white dark:bg-[#26292e] border border-slate-200 dark:border-[#383d44] text-[11px] text-slate-800 dark:text-slate-100 focus:outline-none"
                              >
                                {CHAT_MODE_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                              <select
                                value={accCfg.mode ?? 'inherit'}
                                onChange={(e) => {
                                  const v = e.target.value;
                                  updateAccountCfg(prof.id, {
                                    mode:
                                      v === 'inherit'
                                        ? undefined
                                        : (v as AccountAutoPilotSettings['mode']),
                                  });
                                }}
                                aria-label={`Delivery mode for ${prof.name}`}
                                className="min-h-[30px] px-2 rounded-lg bg-white dark:bg-[#26292e] border border-slate-200 dark:border-[#383d44] text-[11px] text-slate-800 dark:text-slate-100 focus:outline-none"
                              >
                                <option value="inherit">Global Approval</option>
                                <option value="auto_send">Auto-Send</option>
                                <option value="auto_draft">Manual Approval</option>
                              </select>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Adaptive Profile Editor for Selected Account */}
                    {inspectedProfile && onUpdateProfilePersona && (
                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5">
                            <UserCheck className="w-3.5 h-3.5 text-[#646bd9]" />
                            <span>Adaptive Persona: {inspectedProfile.name}</span>
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Loaded dynamically per reply
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={inspectedProfile.personality ?? ''}
                            onChange={(e) =>
                              onUpdateProfilePersona(inspectedProfile.id, {
                                personality: e.target.value,
                              })
                            }
                            placeholder="Personality (e.g. warm, witty)"
                            className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-[#26292e] border border-slate-200 dark:border-[#383d44] text-xs text-slate-900 dark:text-white focus:outline-none"
                          />
                          <input
                            type="text"
                            value={inspectedProfile.communicationStyle ?? ''}
                            onChange={(e) =>
                              onUpdateProfilePersona(inspectedProfile.id, {
                                communicationStyle: e.target.value,
                              })
                            }
                            placeholder="Style (e.g. concise, teasing)"
                            className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-[#26292e] border border-slate-200 dark:border-[#383d44] text-xs text-slate-900 dark:text-white focus:outline-none"
                          />
                          <input
                            type="text"
                            value={inspectedProfile.preferredLanguage ?? ''}
                            onChange={(e) =>
                              onUpdateProfilePersona(inspectedProfile.id, {
                                preferredLanguage: e.target.value,
                              })
                            }
                            placeholder="Language (auto / match sender)"
                            className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-[#26292e] border border-slate-200 dark:border-[#383d44] text-xs text-slate-900 dark:text-white focus:outline-none"
                          />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={inspectedProfile.city ?? ''}
                            onChange={(e) =>
                              onUpdateProfilePersona(inspectedProfile.id, {city: e.target.value})
                            }
                            placeholder="Location / City"
                            className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-[#26292e] border border-slate-200 dark:border-[#383d44] text-xs text-slate-900 dark:text-white focus:outline-none"
                          />
                          <input
                            type="text"
                            value={(inspectedProfile.hobbies ?? []).join(', ')}
                            onChange={(e) =>
                              onUpdateProfilePersona(inspectedProfile.id, {
                                hobbies: e.target.value
                                  .split(',')
                                  .map((h) => h.trim())
                                  .filter(Boolean),
                              })
                            }
                            placeholder="Interests (comma-separated)"
                            className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-[#26292e] border border-slate-200 dark:border-[#383d44] text-xs text-slate-900 dark:text-white focus:outline-none"
                          />
                          <input
                            type="text"
                            value={inspectedProfile.relationshipContext ?? ''}
                            onChange={(e) =>
                              onUpdateProfilePersona(inspectedProfile.id, {
                                relationshipContext: e.target.value,
                              })
                            }
                            placeholder="Relationship context"
                            className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-[#26292e] border border-slate-200 dark:border-[#383d44] text-xs text-slate-900 dark:text-white focus:outline-none"
                          />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={inspectedProfile.occupation ?? ''}
                            onChange={(e) =>
                              onUpdateProfilePersona(inspectedProfile.id, {
                                occupation: e.target.value,
                              })
                            }
                            placeholder="Work / Occupation"
                            className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-[#26292e] border border-slate-200 dark:border-[#383d44] text-xs text-slate-900 dark:text-white focus:outline-none"
                          />
                          <input
                            type="text"
                            value={inspectedProfile.about ?? ''}
                            onChange={(e) =>
                              onUpdateProfilePersona(inspectedProfile.id, {about: e.target.value})
                            }
                            placeholder="Bio / Story (fetched from site)"
                            className="sm:col-span-2 min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-[#26292e] border border-slate-200 dark:border-[#383d44] text-xs text-slate-900 dark:text-white focus:outline-none"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Queue Triggers */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Smart Message Detection Triggers
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] cursor-pointer">
                    <div className="flex items-center gap-2 min-w-0">
                      <MessageSquare className="w-4 h-4 text-[#646bd9] shrink-0" />
                      <span className="text-xs font-medium text-slate-900 dark:text-white truncate">
                        Incoming Messages (ASAP)
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={config.replyIncomingTasks}
                      onChange={(e) => onUpdateConfig({replyIncomingTasks: e.target.checked})}
                      className="w-4 h-4 accent-[#646bd9] rounded"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] cursor-pointer">
                    <div className="flex items-center gap-2 min-w-0">
                      <Flame className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span className="text-xs font-medium text-slate-900 dark:text-white truncate">
                        New Limits (Profile Provo)
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={config.provoNewLimits}
                      onChange={(e) => onUpdateConfig({provoNewLimits: e.target.checked})}
                      className="w-4 h-4 accent-emerald-500 rounded"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] cursor-pointer">
                    <div className="flex items-center gap-2 min-w-0">
                      <Crown className="w-4 h-4 text-[#646bd9] shrink-0" />
                      <span className="text-xs font-medium text-slate-900 dark:text-white truncate">
                        Premium &amp; VIP Old Convos
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={config.premiumVipOldConvo}
                      onChange={(e) => onUpdateConfig({premiumVipOldConvo: e.target.checked})}
                      className="w-4 h-4 accent-[#646bd9] rounded"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] cursor-pointer">
                    <div className="flex items-center gap-2 min-w-0">
                      <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
                      <span className="text-xs font-medium text-slate-900 dark:text-white truncate">
                        20m No-Reply Follow-Up
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={config.nudgeUnanswered}
                      onChange={(e) => onUpdateConfig({nudgeUnanswered: e.target.checked})}
                      className="w-4 h-4 accent-[#646bd9] rounded"
                    />
                  </label>
                </div>

                {/* Online + Offline Follow-Up & 10-Limit Cycle Controls */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <label className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] cursor-pointer">
                    <div className="min-w-0">
                      <span className="block text-xs font-medium text-slate-900 dark:text-white truncate">
                        Follow-Up Online &amp; Offline RUs
                      </span>
                      <span className="block text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        Resets to 10 Chat / 2 Mail on RU reply
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={config.followUpOffline !== false}
                      onChange={(e) => onUpdateConfig({followUpOffline: e.target.checked})}
                      className="w-4 h-4 accent-emerald-500 rounded shrink-0"
                    />
                  </label>

                  <div className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e]">
                    <div className="min-w-0">
                      <span className="block text-xs font-medium text-slate-900 dark:text-white truncate">
                        Max Follow-Ups (10-Limit Cycle)
                      </span>
                      <span className="block text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        Resets back to 0 when RU replies
                      </span>
                    </div>
                    <select
                      value={config.maxNoReplyFollowUps ?? 3}
                      onChange={(e) =>
                        onUpdateConfig({maxNoReplyFollowUps: Number(e.target.value) || 3})
                      }
                      aria-label="Max follow-ups per RU response cycle"
                      className="min-h-[30px] px-2 rounded-lg bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#373b42] text-xs font-mono text-slate-900 dark:text-white focus:outline-none shrink-0"
                    >
                      <option value={3}>3 FUP</option>
                      <option value={5}>5 FUP</option>
                      <option value={10}>10 (Full)</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Style & Compliance Switches */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onUpdateConfig({useAsianAbbr: !config.useAsianAbbr})}
                  className={`min-h-[34px] px-3 rounded-lg border text-xs font-medium transition-colors ${
                    config.useAsianAbbr
                      ? 'bg-[#646bd9]/15 border-[#646bd9]/40 text-[#646bd9] dark:text-[#969cf7]'
                      : 'bg-slate-100 dark:bg-[#1e2024] border-slate-200 dark:border-[#363a40] text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Casual Abbr: {config.useAsianAbbr ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateConfig({humanStyle: !config.humanStyle})}
                  className={`min-h-[34px] px-3 rounded-lg border text-xs font-medium transition-colors ${
                    config.humanStyle
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-100 dark:bg-[#1e2024] border-slate-200 dark:border-[#363a40] text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Human Typos: {config.humanStyle ? 'ON' : 'OFF'}
                </button>
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                  Human-review escalation active · cancels pending replies immediately on Stop
                </span>
              </div>
            </>
          )}

          {activeTab === 'preview' && (
            <div className="space-y-4">
              {/* Live Typing Indicator + AI Reply Preview */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  AI Reply Preview
                </h3>

                {pendingReply ? (
                  <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/35 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Clock className="w-4 h-4 text-emerald-600 dark:text-emerald-400 animate-pulse shrink-0" />
                        <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {pendingReply.profileName.split(' ')[0]} → {pendingReply.clientName}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                          Typing... sending in {pendingRemSec}s
                        </span>
                      </div>
                      {onCancelPending && (
                        <button
                          type="button"
                          onClick={onCancelPending}
                          className="min-h-[30px] px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold shrink-0"
                        >
                          Cancel Send
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-slate-800 dark:text-slate-100 bg-white/70 dark:bg-[#1e2024] p-2.5 rounded-lg border border-emerald-500/20">
                      {pendingReply.text}
                    </p>
                  </div>
                ) : draftEntries.length > 0 ? (
                  <div className="space-y-2">
                    {draftEntries.map(({convId, text, conv}) => (
                      <div
                        key={convId}
                        className="p-3 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-white">
                            {conv?.clientName || convId} · Manual Approval Required
                          </span>
                          <div className="flex items-center gap-1.5">
                            {onDiscardDraft && (
                              <button
                                type="button"
                                onClick={() => onDiscardDraft(convId)}
                                className="min-h-[30px] px-2.5 rounded-lg bg-slate-200 dark:bg-[#2e3238] text-[11px] font-medium text-slate-700 dark:text-slate-200"
                              >
                                Discard
                              </button>
                            )}
                            {onApproveDraft && (
                              <button
                                type="button"
                                onClick={() => onApproveDraft(convId)}
                                className="min-h-[30px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                              >
                                <Send className="w-3 h-3" />
                                <span>Approve &amp; Send</span>
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-200">{text}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] text-xs text-slate-500 dark:text-slate-400">
                    No reply pending or awaiting approval right now.
                  </div>
                )}
              </div>

              {/* Isolated Conversation History per Account */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-[#646bd9]" />
                    <span>Conversation History (Isolated Account)</span>
                  </h3>
                  <select
                    value={inspectedProfile?.id || ''}
                    onChange={(e) => setInspectedProfileId(e.target.value)}
                    className="min-h-[32px] px-2.5 rounded-lg bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-xs text-slate-900 dark:text-white focus:outline-none"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.id})
                      </option>
                    ))}
                  </select>
                </div>

                {isolatedConversations.length === 0 ? (
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] text-xs text-slate-500 dark:text-slate-400">
                    No conversations found for this account yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-[#2e3238] rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] max-h-64 overflow-y-auto">
                    {isolatedConversations.map((conv) => {
                      const lastMsg = conv.messages[conv.messages.length - 1];
                      return (
                        <button
                          key={conv.id}
                          type="button"
                          onClick={() => {
                            onOpenConversation(conv.id);
                            onClose();
                          }}
                          className="w-full text-left px-3.5 py-2.5 hover:bg-slate-100 dark:hover:bg-[#262a30] transition-colors space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {conv.clientName}
                            </span>
                            <span className="text-[11px] font-mono text-slate-400 shrink-0">
                              {conv.lastMessageTime}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                            {lastMsg
                              ? `${lastMsg.sender === 'operator' ? 'You: ' : ''}${lastMsg.text}`
                              : 'No messages yet'}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'logs' && (
            <div className="space-y-4">
              {/* Gemini API Status Card (Zero Keys Exposed) */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#32363c] flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white">
                      Gemini API Status
                    </span>
                    <span
                      className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded ${
                        geminiStatus?.configured
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {geminiStatus?.configured ? 'Connected' : 'Not Configured'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Primary: {geminiStatus?.model || 'gemini-4-hydrogen'} · Fallback:{' '}
                    {geminiStatus?.fallbackModel || 'gemini-3.5-flash-lite'} · Keys protected server-side
                  </p>
                </div>
                {onRefreshGeminiStatus && (
                  <button
                    type="button"
                    onClick={onRefreshGeminiStatus}
                    className="min-h-[32px] px-2.5 rounded-lg bg-white dark:bg-[#282b30] border border-slate-200 dark:border-[#383d44] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Check Status</span>
                  </button>
                )}
              </div>

              {/* Activity Logs */}
              <div className="rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#32363c] overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-[#32363c] flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Activity Logs ({logs.length})
                  </span>
                  {logs.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearLogs}
                      className="text-[11px] text-slate-500 hover:text-rose-500 inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Clear</span>
                    </button>
                  )}
                </div>

                {logs.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                    No Auto-Pilot activity yet. Start Auto-Pilot or click Process 1 Now.
                  </div>
                ) : (
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 dark:divide-[#2c3036]">
                    {logs.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => {
                          onOpenConversation(entry.conversationId);
                          onClose();
                        }}
                        className="w-full text-left px-3.5 py-2.5 hover:bg-slate-100 dark:hover:bg-[#262a30] transition-colors space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {entry.clientName}{' '}
                            <span className="font-normal text-slate-500 dark:text-slate-400">
                              · {entry.profileName.split(' ')[0]} · {entry.reason}
                            </span>
                          </span>
                          <span
                            className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded shrink-0 inline-flex items-center gap-1 ${
                              entry.status === 'sent'
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : entry.status === 'drafted'
                                ? 'bg-[#646bd9]/15 text-[#646bd9] dark:text-[#969cf7]'
                                : entry.status === 'escalated'
                                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                : entry.status === 'cancelled'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-slate-200 dark:bg-[#32363c] text-slate-500'
                            }`}
                          >
                            {entry.status === 'escalated' && <ShieldAlert className="w-3 h-3" />}
                            <span>
                              {entry.status} · {entry.timestamp}
                            </span>
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                          {entry.text}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
