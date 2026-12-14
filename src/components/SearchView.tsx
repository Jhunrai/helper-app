import {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  MapPin,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  UserCheck,
  Wifi,
} from 'lucide-react';
import {
  AiPresetType,
  AssignedProfile,
  ProfileMode,
  SearchProfileCandidate,
} from '../types';
import {formatPersonaSummary} from '../services/helperApi';
import {checkAntiMisleadPolicy} from '../utils/policyGuard';

interface SearchViewProps {
  profiles: AssignedProfile[];
  candidates: SearchProfileCandidate[];
  loading: boolean;
  errorMessage: string | null;
  isLiveMode: boolean;
  onSearch: (opts: {
    tuId: string;
    onlineOnly: boolean;
    ageFrom?: number;
    ageTo?: number;
    query?: string;
  }) => Promise<void> | void;
  onSendChatRequest: (candidate: SearchProfileCandidate, text: string) => Promise<void>;
  onOpenDialog: (conversationId: string) => void;
  onGenerateAiCopy?: (params: {
    preset: AiPresetType;
    accountId?: string;
    chatMode?: string;
    clientName: string;
    profileSummary: string;
    personaSummary?: string;
    lastConversation: string;
    extraNote?: string;
    useAsianAbbr?: boolean;
    humanStyle?: boolean;
    clientStatus?: 'online' | 'offline';
    charLimit?: number;
    profileMode?: ProfileMode;
    singleReply?: boolean;
    avoidPhrases?: string[];
  }) => Promise<string>;
}

const EMOJI_CHECK_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/u;

function formatCandidateProfileSummary(c: SearchProfileCandidate): string {
  const parts: string[] = [`Name: ${c.name}`];
  if (c.age) parts.push(`Age: ${c.age}`);
  const loc = [c.city, c.country].filter(Boolean).join(', ');
  if (loc) parts.push(`Location: ${loc}`);
  if (c.occupation) parts.push(`Work / Occupation: ${c.occupation}`);
  if (c.hobbies?.length) parts.push(`Interests: ${c.hobbies.join(', ')}`);
  if (c.goals?.length) parts.push(`Goals: ${c.goals.join(', ')}`);
  if (c.about) parts.push(`Bio: ${c.about}`);
  if (!loc && !c.hobbies?.length && !c.about && !c.occupation) {
    parts.push('Profile Details: Blank / minimal profile (use a light curiosity hook)');
  }
  return parts.join('\n');
}

function validateChatRequestDraft(text: string, candidateName: string) {
  const trimmed = text.trim();
  const firstLower = (candidateName.trim().split(/\s+/)[0] || '').toLowerCase();
  const hasEmoji = EMOJI_CHECK_REGEX.test(trimmed);
  const hasHyphen = /[-–—]/.test(trimmed);
  const under220 = trimmed.length > 0 && trimmed.length < 220;
  const startsCasualLower =
    !firstLower ||
    new RegExp(`^(hey|hi)\\s+${firstLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[,\\s]`).test(
      trimmed
    );
  const capsWords = trimmed.match(/\b[A-Z]{2,}\b/g) ?? [];
  const policyCheck = trimmed ? checkAntiMisleadPolicy(trimmed, {isMail: false}) : null;
  const policyErr =
    policyCheck && !policyCheck.isClean
      ? `Blocked (${policyCheck.reasons.join(', ')}): remove restricted words.`
      : null;

  return {
    trimmed,
    length: trimmed.length,
    hasEmoji,
    hasHyphen,
    under220,
    startsCasualLower,
    capsCount: capsWords.length,
    policyErr,
    isValid: Boolean(trimmed) && under220 && !hasEmoji && !hasHyphen && !policyErr,
  };
}

export function SearchView({
  profiles,
  candidates,
  loading,
  errorMessage,
  isLiveMode,
  onSearch,
  onSendChatRequest,
  onOpenDialog,
  onGenerateAiCopy,
}: SearchViewProps) {
  const [selectedTuId, setSelectedTuId] = useState<string>(() => profiles[0]?.id ?? '');
  const [onlineOnly, setOnlineOnly] = useState(true);
  const [ageFromInput, setAgeFromInput] = useState('');
  const [ageToInput, setAgeToInput] = useState('');
  const [queryInput, setQueryInput] = useState('');

  const [draftsByKey, setDraftsByKey] = useState<Record<string, string>>({});
  const [generatingKey, setGeneratingKey] = useState<string | null>(null);
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const [batchGenerating, setBatchGenerating] = useState(false);
  const [batchSending, setBatchSending] = useState(false);
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const [recentOpeners, setRecentOpeners] = useState<string[]>([]);

  useEffect(() => {
    if (profiles.length > 0 && !profiles.some((p) => p.id === selectedTuId)) {
      setSelectedTuId(profiles[0].id);
    }
  }, [profiles, selectedTuId]);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === selectedTuId) ?? profiles[0] ?? null,
    [profiles, selectedTuId]
  );

  const triggerSearch = (overrideOnline?: boolean, overrideTuId?: string) => {
    const tuId = overrideTuId ?? selectedTuId;
    if (!tuId) return;
    const ageFromNum = Number(ageFromInput);
    const ageToNum = Number(ageToInput);
    void onSearch({
      tuId,
      onlineOnly: overrideOnline ?? onlineOnly,
      ageFrom: Number.isFinite(ageFromNum) && ageFromNum >= 18 ? ageFromNum : undefined,
      ageTo: Number.isFinite(ageToNum) && ageToNum >= 18 ? ageToNum : undefined,
      query: queryInput.trim() || undefined,
    });
  };

  useEffect(() => {
    if (selectedTuId) {
      triggerSearch();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTuId, onlineOnly]);

  const filteredCandidates = useMemo(() => {
    const ageFromNum = Number(ageFromInput);
    const ageToNum = Number(ageToInput);
    const q = queryInput.trim().toLowerCase();
    return candidates.filter((c) => {
      if (selectedTuId && c.tuId !== selectedTuId) return false;
      if (onlineOnly && !c.isOnline) return false;
      if (Number.isFinite(ageFromNum) && ageFromNum >= 18 && c.age && c.age < ageFromNum) {
        return false;
      }
      if (Number.isFinite(ageToNum) && ageToNum >= 18 && c.age && c.age > ageToNum) {
        return false;
      }
      if (q) {
        const hay = [
          c.name,
          c.ruId,
          c.city,
          c.country,
          c.about,
          c.occupation,
          ...(c.hobbies ?? []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [candidates, selectedTuId, onlineOnly, ageFromInput, ageToInput, queryInput]);

  const generateForCandidate = async (candidate: SearchProfileCandidate) => {
    if (!onGenerateAiCopy) return '';
    setGeneratingKey(candidate.id);
    setCardErrors((prev) => {
      const next = {...prev};
      delete next[candidate.id];
      return next;
    });
    try {
      const generated = await onGenerateAiCopy({
        preset: 'chat_request',
        accountId: activeProfile?.id || candidate.tuId,
        chatMode: 'casual',
        clientName: candidate.name,
        profileSummary: formatCandidateProfileSummary(candidate),
        personaSummary: formatPersonaSummary(activeProfile, 'casual'),
        lastConversation: '',
        useAsianAbbr: true,
        humanStyle: false,
        clientStatus: candidate.isOnline ? 'online' : 'offline',
        charLimit: 219,
        singleReply: true,
        avoidPhrases: recentOpeners.slice(0, 10),
      });
      const clean = generated.replace(/^\d+[.)]\s+/, '').trim();
      if (clean) {
        setDraftsByKey((prev) => ({...prev, [candidate.id]: clean}));
        setRecentOpeners((prev) => [clean, ...prev.slice(0, 14)]);
      }
      return clean;
    } catch (err) {
      setCardErrors((prev) => ({
        ...prev,
        [candidate.id]: err instanceof Error ? err.message : 'Unable to generate chat request opener.',
      }));
      return '';
    } finally {
      setGeneratingKey((curr) => (curr === candidate.id ? null : curr));
    }
  };

  const handleSendOne = async (candidate: SearchProfileCandidate, textOverride?: string) => {
    const draft = (textOverride ?? draftsByKey[candidate.id] ?? '').trim();
    const check = validateChatRequestDraft(draft, candidate.name);
    if (!check.trimmed) {
      setCardErrors((prev) => ({
        ...prev,
        [candidate.id]: 'Generate or type a chat request opener first.',
      }));
      return false;
    }
    if (check.policyErr) {
      setCardErrors((prev) => ({...prev, [candidate.id]: check.policyErr!}));
      return false;
    }
    if (check.hasEmoji || check.hasHyphen || !check.under220) {
      setCardErrors((prev) => ({
        ...prev,
        [candidate.id]: 'Opener must be under 220 chars with zero emojis and zero hyphens.',
      }));
      return false;
    }

    setSendingKey(candidate.id);
    setCardErrors((prev) => {
      const next = {...prev};
      delete next[candidate.id];
      return next;
    });
    try {
      await onSendChatRequest(candidate, check.trimmed);
      return true;
    } catch (err) {
      setCardErrors((prev) => ({
        ...prev,
        [candidate.id]: err instanceof Error ? err.message : 'Failed to send chat request.',
      }));
      return false;
    } finally {
      setSendingKey((curr) => (curr === candidate.id ? null : curr));
    }
  };

  const handleBatchGenerateOnline = async () => {
    if (!onGenerateAiCopy || batchGenerating) return;
    const targets = filteredCandidates
      .filter((c) => c.isOnline && !c.alreadyRequested && c.chatLimitsLeft !== 0)
      .slice(0, 8);
    if (targets.length === 0) return;
    setBatchGenerating(true);
    try {
      for (const candidate of targets) {
        if (draftsByKey[candidate.id]?.trim()) continue;
        await generateForCandidate(candidate);
      }
    } finally {
      setBatchGenerating(false);
    }
  };

  const handleBatchSendReady = async () => {
    if (batchSending) return;
    const readyTargets = filteredCandidates.filter((c) => {
      if (!c.isOnline || c.alreadyRequested || c.chatLimitsLeft === 0) return false;
      const draft = draftsByKey[c.id] ?? '';
      return validateChatRequestDraft(draft, c.name).isValid;
    });
    if (readyTargets.length === 0) return;

    setBatchSending(true);
    try {
      for (const candidate of readyTargets) {
        await handleSendOne(candidate);
      }
    } finally {
      setBatchSending(false);
    }
  };

  const onlineCount = filteredCandidates.filter((c) => c.isOnline).length;
  const readyToSendCount = filteredCandidates.filter((c) => {
    if (!c.isOnline || c.alreadyRequested || c.chatLimitsLeft === 0) return false;
    return validateChatRequestDraft(draftsByKey[c.id] ?? '', c.name).isValid;
  }).length;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50 dark:bg-[#1b1d20] p-4 lg:p-6 pb-24 lg:pb-8">
      <div className="max-w-7xl mx-auto space-y-5">
        {/* Top Header & Filters */}
        <div className="rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] p-4 lg:p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                  Search &amp; Online Chat Requests
                </h1>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-md px-2 py-0.5">
                  <Wifi className="w-3 h-3" />
                  <span>{onlineCount} online</span>
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  helper-app.com/v3/search
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Generates personalized low-pressure first-contact openers (&lt;220 chars, lowercase
                greeting, 2–3 CAPS emphasis words, shorthand, zero emojis/hyphens) for online users.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {onGenerateAiCopy && (
                <button
                  type="button"
                  onClick={() => void handleBatchGenerateOnline()}
                  disabled={batchGenerating || onlineCount === 0}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#646bd9] hover:bg-[#575ec7] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                >
                  {batchGenerating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{batchGenerating ? 'Drafting Online...' : 'Draft All Online'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleBatchSendReady()}
                disabled={batchSending || readyToSendCount === 0}
                className="min-h-[38px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                {batchSending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>Send Ready ({readyToSendCount})</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[220px_1fr_90px_90px_auto_auto] gap-2.5 items-center">
            <select
              value={selectedTuId}
              onChange={(e) => setSelectedTuId(e.target.value)}
              aria-label="Active profile account"
              className="min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-[#1b1d20] border border-slate-200 dark:border-[#34383e] text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') triggerSearch();
                }}
                placeholder="Search name, ID, location, hobby, or bio..."
                className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-slate-50 dark:bg-[#1b1d20] border border-slate-200 dark:border-[#34383e] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
              />
            </div>

            <input
              type="number"
              min={18}
              max={99}
              value={ageFromInput}
              onChange={(e) => setAgeFromInput(e.target.value)}
              placeholder="Min age"
              aria-label="Minimum age"
              className="min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-[#1b1d20] border border-slate-200 dark:border-[#34383e] text-xs font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
            />

            <input
              type="number"
              min={18}
              max={99}
              value={ageToInput}
              onChange={(e) => setAgeToInput(e.target.value)}
              placeholder="Max age"
              aria-label="Maximum age"
              className="min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-[#1b1d20] border border-slate-200 dark:border-[#34383e] text-xs font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
            />

            <button
              type="button"
              role="switch"
              aria-checked={onlineOnly}
              onClick={() => setOnlineOnly((v) => !v)}
              className={`min-h-[40px] px-3 rounded-xl border text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors ${
                onlineOnly
                  ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-50 dark:bg-[#1b1d20] border-slate-200 dark:border-[#34383e] text-slate-600 dark:text-slate-400'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  onlineOnly ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                }`}
              />
              <span>Online Only</span>
            </button>

            <button
              type="button"
              onClick={() => triggerSearch()}
              disabled={loading}
              className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Searching...' : 'Search'}</span>
            </button>
          </div>
        </div>

        {errorMessage && (
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Candidate Cards */}
        {loading && filteredCandidates.length === 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {[1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-72 rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] animate-pulse"
              />
            ))}
          </div>
        ) : filteredCandidates.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              No matching profiles found
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {onlineOnly
                ? 'No currently online candidates matched your filters. Turn off "Online Only" or refresh search.'
                : 'Try adjusting your age range, search query, or active profile.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredCandidates.map((candidate) => {
              const draft = draftsByKey[candidate.id] ?? '';
              const check = validateChatRequestDraft(draft, candidate.name);
              const isBlankProfile =
                !candidate.city &&
                !candidate.country &&
                !candidate.about &&
                !candidate.occupation &&
                !candidate.hobbies?.length;
              const isGenerating = generatingKey === candidate.id;
              const isSending = sendingKey === candidate.id;
              const cardErr = cardErrors[candidate.id];
              const locationLabel = [candidate.city, candidate.country].filter(Boolean).join(', ');
              const initials = candidate.name
                .split(/\s+/)
                .map((w) => w[0])
                .join('')
                .slice(0, 2)
                .toUpperCase();

              return (
                <div
                  key={candidate.id}
                  className="rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] p-4 flex flex-col justify-between gap-3.5"
                >
                  {/* Profile Header */}
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="relative shrink-0">
                          {candidate.avatarUrl ? (
                            <img
                              src={candidate.avatarUrl}
                              alt={candidate.name}
                              className="w-12 h-12 rounded-xl object-cover border border-slate-200 dark:border-[#3a3e45]"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-[#2d3138] border border-slate-200 dark:border-[#3a3e45] flex items-center justify-center text-xs font-bold text-slate-600 dark:text-slate-300">
                              {initials || 'RU'}
                            </div>
                          )}
                          <span
                            className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-white dark:border-[#24272b] ${
                              candidate.isOnline ? 'bg-emerald-500' : 'bg-slate-400'
                            }`}
                          />
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                              {candidate.name}
                              {candidate.age ? `, ${candidate.age}` : ''}
                            </h3>
                          </div>
                          <p className="text-[11px] font-mono text-slate-400">
                            ID {candidate.ruId} ·{' '}
                            <span
                              className={
                                candidate.isOnline
                                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                  : 'text-slate-400'
                              }
                            >
                              {candidate.isOnline ? 'Online now' : candidate.lastSeenText || 'Offline'}
                            </span>
                          </p>
                          {locationLabel && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5 truncate">
                              <MapPin className="w-3 h-3 shrink-0" />
                              <span className="truncate">{locationLabel}</span>
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {typeof candidate.chatLimitsLeft === 'number' && (
                          <span className="text-[10px] font-mono tabular-nums px-2 py-0.5 rounded bg-slate-100 dark:bg-[#2d3138] text-slate-600 dark:text-slate-300">
                            Chat {candidate.chatLimitsLeft}
                          </span>
                        )}
                        {candidate.alreadyRequested && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                            <Check className="w-3 h-3" />
                            <span>Sent</span>
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Profile Body Summary */}
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200/80 dark:border-[#30343a] space-y-1.5 text-xs">
                      {isBlankProfile ? (
                        <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                          Blank profile — AI will use a light curiosity hook opener.
                        </p>
                      ) : (
                        <>
                          {candidate.occupation && (
                            <p className="text-[11px] text-slate-700 dark:text-slate-300">
                              <span className="text-slate-400">Work:</span> {candidate.occupation}
                            </p>
                          )}
                          {candidate.hobbies && candidate.hobbies.length > 0 && (
                            <p className="text-[11px] text-slate-700 dark:text-slate-300">
                              <span className="text-slate-400">Interests:</span>{' '}
                              {candidate.hobbies.slice(0, 5).join(', ')}
                            </p>
                          )}
                          {candidate.about && (
                            <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-3 leading-relaxed">
                              {candidate.about}
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Opener Composer & Actions */}
                  <div className="space-y-2.5">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-slate-500 dark:text-slate-400">
                          Chat Request Opener
                        </span>
                        <span
                          className={`font-mono tabular-nums ${
                            check.length >= 220
                              ? 'text-rose-500 font-semibold'
                              : check.length > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-400'
                          }`}
                        >
                          {check.length}/219
                        </span>
                      </div>

                      <textarea
                        rows={3}
                        maxLength={219}
                        value={draft}
                        onChange={(e) => {
                          setDraftsByKey((prev) => ({...prev, [candidate.id]: e.target.value}));
                          setCardErrors((prev) => {
                            if (!prev[candidate.id]) return prev;
                            const next = {...prev};
                            delete next[candidate.id];
                            return next;
                          });
                        }}
                        placeholder={
                          isLiveMode
                            ? 'Click Generate to craft a personalized opener...'
                            : 'Click Generate to draft a chat request opener...'
                        }
                        className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-[#1b1d20] border border-slate-200 dark:border-[#34383e] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 resize-none focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
                      />

                      {check.trimmed && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]">
                          <span
                            className={
                              !check.hasEmoji
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-500 font-semibold'
                            }
                          >
                            {!check.hasEmoji ? 'No emojis ✓' : 'Remove emojis'}
                          </span>
                          <span
                            className={
                              !check.hasHyphen
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-500 font-semibold'
                            }
                          >
                            {!check.hasHyphen ? 'No hyphens ✓' : 'Remove hyphens'}
                          </span>
                          <span
                            className={
                              check.startsCasualLower
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }
                          >
                            {check.startsCasualLower ? 'Lowercase greeting ✓' : 'Check greeting'}
                          </span>
                          <span
                            className={
                              check.capsCount >= 2 && check.capsCount <= 4
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-400'
                            }
                          >
                            CAPS emphasis: {check.capsCount}
                          </span>
                          {check.policyErr && (
                            <span className="text-rose-500 font-semibold">{check.policyErr}</span>
                          )}
                        </div>
                      )}

                      {cardErr && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400 leading-snug">
                          {cardErr}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {onGenerateAiCopy && (
                        <button
                          type="button"
                          onClick={() => void generateForCandidate(candidate)}
                          disabled={isGenerating || isSending}
                          className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#646bd9]/10 hover:bg-[#646bd9]/20 border border-[#646bd9]/30 text-[#5259cc] dark:text-[#a2a8ff] text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 transition-colors"
                        >
                          {isGenerating ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          <span>{draft ? 'Regenerate' : 'Generate'}</span>
                        </button>
                      )}

                      {candidate.alreadyRequested && candidate.existingConversationId ? (
                        <button
                          type="button"
                          onClick={() => onOpenDialog(candidate.existingConversationId!)}
                          className="flex-1 min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Open Dialog</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleSendOne(candidate)}
                          disabled={
                            isSending ||
                            isGenerating ||
                            !candidate.isOnline ||
                            candidate.chatLimitsLeft === 0
                          }
                          title={
                            !candidate.isOnline
                              ? 'Chat requests apply to online users'
                              : candidate.chatLimitsLeft === 0
                              ? 'No chat limits remaining'
                              : 'Send Chat Request'
                          }
                          className="flex-1 min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                        >
                          {isSending ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Send className="w-3.5 h-3.5" />
                          )}
                          <span>{isSending ? 'Sending...' : 'Send Request'}</span>
                        </button>
                      )}

                      {!candidate.alreadyRequested && candidate.existingConversationId && (
                        <button
                          type="button"
                          onClick={() => onOpenDialog(candidate.existingConversationId!)}
                          title="Open existing dialog"
                          className="min-h-[38px] min-w-[38px] px-2.5 rounded-xl bg-slate-100 dark:bg-[#2d3138] hover:bg-slate-200 dark:hover:bg-[#353940] text-slate-700 dark:text-slate-200 inline-flex items-center justify-center"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {candidate.hasExistingChat && !candidate.alreadyRequested && (
                      <p className="text-[10px] text-slate-400 flex items-center gap-1">
                        <MessageSquare className="w-3 h-3" />
                        <span>Existing dialog already open</span>
                      </p>
                    )}
                    {!candidate.isOnline && (
                      <p className="text-[10px] text-slate-400 flex items-center gap-1">
                        <UserCheck className="w-3 h-3" />
                        <span>Offline user — chat requests apply when online</span>
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
