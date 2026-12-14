import React, {useEffect, useState} from 'react';
import {
  Bot,
  Check,
  Clock,
  Copy,
  FileSpreadsheet,
  Flame,
  Globe,
  Heart,
  HelpCircle,
  Image as ImageIcon,
  Languages,
  MailPlus,
  MessageSquare,
  MessageSquareText,
  Paperclip,
  Pause,
  Play,
  Send,
  Smile,
  Sparkles,
  Trash2,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import {
  AiPresetType,
  AssignedProfile,
  Conversation,
  MediaAsset,
  ProfileMode,
  QuickReply,
  SendingCampaign,
  SendingSlot,
} from '../types';
import {formatPersonaSummary} from '../services/helperApi';
import {SafeImage} from './SafeImage';

export type SendingSection = 'sendings' | 'dispatch' | 'replies';

const SLOT_LABELS = [
  'First',
  'Second',
  'Third',
  'Fourth',
  'Fifth',
  'Sixth',
  'Seventh',
  'Eighth',
  'Ninth',
  'Tenth',
];

const SENDING_TYPES = [
  'New Chat',
  'Icebreaker',
  'New limits',
  'Online',
  'Unanswered',
  'Saved',
] as const;

const QUICK_EMOJIS = ['😊', '😉', '😘', '❤️', '🔥', '🤭', '✨', '🥰'];

function createEmptySlots(): SendingSlot[] {
  return Array.from({length: 10}, () => ({text: ''}));
}

function parseNumberedLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^\d+[.)]\s*/, '').trim())
    .filter(Boolean);
}

interface SendingViewProps {
  campaigns: SendingCampaign[];
  profiles: AssignedProfile[];
  conversations: Conversation[];
  quickReplies: QuickReply[];
  mediaAssets?: MediaAsset[];
  campaignNextRunAt?: Record<string, number>;
  initialSection?: SendingSection;
  autoPilotEnabled?: boolean;
  onToggleAutoPilot?: () => void;
  onOpenAutoPilot?: () => void;
  onOpenReport?: () => void;
  onToggleCampaign: (id: string) => void;
  onToggleAllCampaigns?: (active: boolean) => void;
  onDeleteCampaign?: (id: string) => void;
  onStartAllIcebreakers?: () => void;
  onAddCampaign: (campaign: Omit<SendingCampaign, 'id' | 'sentCount' | 'replyRate'>) => void;
  onSendDirect?: (
    conversationId: string,
    text: string,
    asset?: MediaAsset
  ) => Promise<void> | void;
  onOpenDialog?: (conversationId: string) => void;
  onGenerateAiCopy?: (params: {
    preset: AiPresetType;
    subCategory?: string;
    clientName: string;
    profileSummary: string;
    personaSummary?: string;
    lastConversation: string;
    extraNote?: string;
    useAsianAbbr?: boolean;
    clientStatus?: 'online' | 'offline';
    charLimit?: number;
    isNewLimit?: boolean;
    profileMode?: ProfileMode;
    accountId?: string;
    singleReply?: boolean;
  }) => Promise<string>;
}

export const SendingView: React.FC<SendingViewProps> = ({
  campaigns,
  profiles,
  conversations,
  quickReplies,
  mediaAssets = [],
  campaignNextRunAt = {},
  initialSection = 'sendings',
  autoPilotEnabled = false,
  onToggleAutoPilot,
  onOpenAutoPilot,
  onOpenReport,
  onToggleCampaign,
  onToggleAllCampaigns,
  onDeleteCampaign,
  onStartAllIcebreakers,
  onAddCampaign,
  onSendDirect,
  onOpenDialog,
  onGenerateAiCopy,
}) => {
  const [section, setSection] = useState<SendingSection>(initialSection);

  // New Sending 10-slot composer state
  const [profileId, setProfileId] = useState(profiles[0]?.id || 'all');
  const [sendingType, setSendingType] = useState<string>('New Chat');
  const [messageAmount, setMessageAmount] = useState<'random' | 'sequential'>('random');
  const [intervalSec, setIntervalSec] = useState<number>(244);
  const [useAsianAbbr, setUseAsianAbbr] = useState<boolean>(true);
  const [showAmountHelp, setShowAmountHelp] = useState(false);
  const [slots, setSlots] = useState<SendingSlot[]>(() => createEmptySlots());
  const [bulkAiLoading, setBulkAiLoading] = useState(false);
  const [slotAiLoadingIdx, setSlotAiLoadingIdx] = useState<number | null>(null);
  const [emojiPickerSlotIdx, setEmojiPickerSlotIdx] = useState<number | null>(null);
  const [mediaPickerSlotIdx, setMediaPickerSlotIdx] = useState<number | null>(null);
  const [sendingNotice, setSendingNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Quick Dispatch state (Live targets)
  const [dispatchProfileId, setDispatchProfileId] = useState<string>('all');
  const [dispatchAudience, setDispatchAudience] = useState<
    'new_limits' | 'for_follow_up' | 'online' | 'unanswered' | 'saved' | 'all'
  >('new_limits');
  const [dispatchText, setDispatchText] = useState('');
  const [dispatchUseAsianAbbr, setDispatchUseAsianAbbr] = useState(true);
  const [dispatchAiLoading, setDispatchAiLoading] = useState(false);
  const [sendingTargetId, setSendingTargetId] = useState<string | null>(null);
  const [sentIds, setSentIds] = useState<Record<string, boolean>>({});
  const [copiedReplyId, setCopiedReplyId] = useState<string | null>(null);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (
      profiles.length > 0 &&
      profileId !== 'all' &&
      !profiles.some((p) => p.id === profileId)
    ) {
      setProfileId(profiles[0].id);
    }
  }, [profiles, profileId]);

  useEffect(() => {
    if (section !== 'sendings') return;
    const hasActive = campaigns.some((c) => c.active);
    if (!hasActive) return;
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [section, campaigns]);

  const dispatchTargets = conversations.filter((conv) => {
    if (dispatchProfileId !== 'all' && conv.profileId !== dispatchProfileId) return false;
    if (conv.isBlocked || conv.channel === 'mail') return false;
    if (dispatchAudience === 'new_limits') {
      return Boolean(conv.isNewLimit || conv.incomingLabel === 'New limits');
    }
    if (dispatchAudience === 'for_follow_up') {
      const hasOperatorTalk = conv.messages.some((m) => m.sender === 'operator');
      const lastSender = conv.messages[conv.messages.length - 1]?.sender;
      return hasOperatorTalk && lastSender === 'operator' && conv.chatLimitsLeft !== 0;
    }
    if (dispatchAudience === 'online') return conv.isOnline;
    if (dispatchAudience === 'unanswered') {
      return (
        conv.isUnanswered ||
        conv.unreadCount > 0 ||
        conv.messages[conv.messages.length - 1]?.sender === 'client'
      );
    }
    if (dispatchAudience === 'saved') return conv.isBookmarked;
    return true;
  });

  const selectedProfile = profiles.find((p) => p.id === profileId);

  const updateSlotText = (idx: number, text: string) => {
    setSlots((prev) =>
      prev.map((slot, i) => (i === idx ? {...slot, text: text.slice(0, 300)} : slot))
    );
  };

  const attachMediaToSlot = (idx: number, asset: MediaAsset) => {
    setSlots((prev) =>
      prev.map((slot, i) =>
        i === idx ? {...slot, mediaId: asset.id, mediaTitle: asset.title} : slot
      )
    );
    setMediaPickerSlotIdx(null);
  };

  const removeMediaFromSlot = (idx: number) => {
    setSlots((prev) =>
      prev.map((slot, i) =>
        i === idx ? {...slot, mediaId: undefined, mediaTitle: undefined} : slot
      )
    );
  };

  const handleBulkAiFill = async () => {
    if (!onGenerateAiCopy || bulkAiLoading) return;
    setBulkAiLoading(true);
    setSendingNotice(null);
    try {
      const isNewLim = sendingType.toLowerCase().includes('limit');
      const isProvo = isNewLim || sendingType.toLowerCase().includes('unanswered');
      const personaCtx = formatPersonaSummary(selectedProfile);
      const [batchA, batchB] = await Promise.all([
        onGenerateAiCopy({
          preset: isProvo ? 'provo_nudge' : 'icebreaker',
          subCategory: 'teasing',
          clientName: '{name}',
          profileSummary: `Sending type: ${sendingType}. Profile: ${selectedProfile?.name || 'Creator'}.`,
          personaSummary: personaCtx,
          lastConversation: '',
          extraNote: `Generate 5 distinct engaging ${sendingType} openers using {name} placeholder when natural.`,
          useAsianAbbr,
          clientStatus: 'online',
          charLimit: 124,
          isNewLimit: isNewLim,
          profileMode: 'auto',
          accountId: selectedProfile?.id,
          singleReply: false,
        }),
        onGenerateAiCopy({
          preset: 'provo_nudge',
          subCategory: 'playful_dare',
          clientName: '{name}',
          profileSummary: `Sending type: ${sendingType}. Profile: ${selectedProfile?.name || 'Creator'}.`,
          personaSummary: personaCtx,
          lastConversation: '',
          extraNote: `Generate 5 more distinct playful ${sendingType} phrases different from generic greetings.`,
          useAsianAbbr,
          clientStatus: 'online',
          charLimit: 124,
          isNewLimit: isNewLim,
          profileMode: 'playful',
          accountId: selectedProfile?.id,
          singleReply: false,
        }),
      ]);

      const combined = [...parseNumberedLines(batchA), ...parseNumberedLines(batchB)];
      if (combined.length > 0) {
        setSlots((prev) =>
          prev.map((slot, idx) =>
            slot.text.trim()
              ? slot
              : {...slot, text: (combined[idx] || combined[idx % combined.length] || '').slice(0, 300)}
          )
        );
        setSendingNotice('AI filled the message slots — review or hit Send to start.');
      }
    } catch (err) {
      setSendingNotice(err instanceof Error ? err.message : 'Unable to generate AI slots.');
    } finally {
      setBulkAiLoading(false);
    }
  };

  const handleSingleSlotAi = async (idx: number) => {
    if (!onGenerateAiCopy || slotAiLoadingIdx !== null) return;
    setSlotAiLoadingIdx(idx);
    try {
      const isNewLim = sendingType.toLowerCase().includes('limit');
      const result = await onGenerateAiCopy({
        preset: 'provo_nudge',
        subCategory: idx % 2 === 0 ? 'teasing' : 'playful_dare',
        clientName: '{name}',
        profileSummary: `Sending type: ${sendingType}. Slot #${idx + 1}.`,
        personaSummary: formatPersonaSummary(selectedProfile),
        lastConversation: slots[idx]?.text ? `Rewrite/polish: ${slots[idx].text}` : '',
        useAsianAbbr,
        clientStatus: 'online',
        charLimit: 124,
        isNewLimit: isNewLim,
        profileMode: 'auto',
        accountId: selectedProfile?.id,
        singleReply: true,
      });
      const cleaned = result.replace(/^\d+[.)]\s+/, '').trim();
      if (cleaned) {
        updateSlotText(idx, cleaned);
      }
    } catch {
      // ignore non-fatal
    } finally {
      setSlotAiLoadingIdx(null);
    }
  };

  const handleCreateAndStartSending = (e: React.FormEvent) => {
    e.preventDefault();
    const filledSlots = slots.filter((s) => s.text.trim() || s.mediaId);
    if (filledSlots.length === 0) {
      setSendingNotice('Enter at least 1 message or attach media before starting.');
      return;
    }

    const prof = profiles.find((p) => p.id === profileId) || profiles[0];
    const mins = Math.floor(intervalSec / 60);
    const secs = intervalSec % 60;
    const scheduleLabel = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    onAddCampaign({
      title: `${sendingType} · ${prof?.name.split(' ')[0] || 'All'}`,
      profileId: profileId === 'all' ? 'all' : prof?.id || 'default',
      profileName: profileId === 'all' ? 'All Profiles' : prof?.name || 'Assigned Profile',
      audience: sendingType,
      sendingType,
      messageAmount,
      scheduleLabel,
      countdownSeconds: intervalSec,
      tag: sendingType.toLowerCase().includes('limit') ? 'NL' : 'TT',
      active: true,
      previewText:
        filledSlots[0]?.text.trim() || filledSlots[0]?.mediaTitle || 'Media sending',
      slots: filledSlots,
    });

    setSlots(createEmptySlots());
    setSendingNotice(`Added to Active sendings (${filledSlots.length} phrases queued).`);
  };

  const formatCountdown = (camp: SendingCampaign) => {
    const due = campaignNextRunAt[camp.id];
    if (camp.active && due) {
      const rem = Math.max(0, Math.floor((due - nowMs) / 1000));
      const m = Math.floor(rem / 60);
      const s = rem % 60;
      return `${m}:${String(s).padStart(2, '0')}`;
    }
    const base = camp.countdownSeconds ?? 244;
    const m = Math.floor(base / 60);
    const s = base % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  const handleGenerateDispatchCopy = async (preset: 'provo_nudge' | 'icebreaker') => {
    if (!onGenerateAiCopy || dispatchAiLoading) return;
    setDispatchAiLoading(true);
    try {
      const sample = dispatchTargets[0];
      const sampleProfile =
        (sample ? profiles.find((p) => p.id === sample.profileId) : undefined) || selectedProfile;
      const profileDetails = sample?.profileDetails;
      const summary = profileDetails
        ? [
            profileDetails.age ? `Age: ${profileDetails.age}` : null,
            profileDetails.city || profileDetails.country
              ? `Location: ${[profileDetails.city, profileDetails.country].filter(Boolean).join(', ')}`
              : null,
            profileDetails.occupation ? `Work / Occupation: ${profileDetails.occupation}` : null,
            profileDetails.hobbies?.length ? `Interests: ${profileDetails.hobbies.join(', ')}` : null,
            profileDetails.about ? `About: ${profileDetails.about}` : null,
          ]
            .filter(Boolean)
            .join('\n')
        : `Audience: ${dispatchAudience}`;

      const generated = await onGenerateAiCopy({
        preset,
        subCategory: preset === 'provo_nudge' ? 'teasing' : undefined,
        clientName: sample?.clientName || 'there',
        profileSummary: summary,
        personaSummary: formatPersonaSummary(sampleProfile),
        lastConversation:
          sample?.messages
            .slice(-4)
            .map((m) => `${m.sender === 'operator' ? 'You' : sample.clientName}: ${m.text}`)
            .join('\n') || '',
        useAsianAbbr: dispatchUseAsianAbbr,
        clientStatus: sample?.isOnline ? 'online' : 'offline',
        charLimit: 124,
        isNewLimit: dispatchAudience === 'new_limits',
        profileMode: 'auto',
        accountId: sampleProfile?.id,
        singleReply: true,
      });
      if (generated.trim()) {
        setDispatchText(generated.replace(/^\d+[.)]\s+/, '').trim());
      }
    } catch {
      // non-fatal
    } finally {
      setDispatchAiLoading(false);
    }
  };

  const handleDispatchToContact = async (conv: Conversation) => {
    if (!onSendDirect || !dispatchText.trim() || sendingTargetId) return;
    setSendingTargetId(conv.id);
    try {
      const personalized = dispatchText.trim().replace(/\{name\}/gi, conv.clientName.split(' ')[0]);
      await onSendDirect(conv.id, personalized);
      setSentIds((prev) => ({...prev, [conv.id]: true}));
    } finally {
      setSendingTargetId(null);
    }
  };

  const getProfileName = (id: string) =>
    profiles.find((p) => p.id === id)?.name || 'Assigned Profile';

  const getProfileAvatar = (id: string) =>
    profiles.find((p) => p.id === id)?.avatar;

  const filledCount = slots.filter((s) => s.text.trim() || s.mediaId).length;
  const anyCampaignActive = campaigns.some((c) => c.active);

  return (
    <div className="flex-1 overflow-y-auto pb-24 lg:pb-6">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 space-y-4">
        {/* Top Mode Tabs + Optional Auto Pilot strip */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c]">
            {(
              [
                {key: 'sendings', label: 'Sendings'},
                {key: 'dispatch', label: 'Live Dispatch'},
                {key: 'replies', label: 'Manage Replies'},
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setSection(tab.key)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  section === tab.key
                    ? 'bg-[#646bd9] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {(onToggleAutoPilot || onOpenAutoPilot || onOpenReport) && (
            <div className="flex flex-wrap items-center gap-2">
              {onOpenReport && (
                <button
                  type="button"
                  onClick={onOpenReport}
                  className="min-h-[36px] px-3 rounded-xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-[#2c3036]"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Report</span>
                </button>
              )}
              {onOpenAutoPilot && (
                <button
                  type="button"
                  onClick={onOpenAutoPilot}
                  className="min-h-[36px] px-3 rounded-xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-[#2c3036]"
                >
                  <Bot
                    className={`w-3.5 h-3.5 ${
                      autoPilotEnabled ? 'text-emerald-500 animate-pulse' : 'text-slate-400'
                    }`}
                  />
                  <span>Auto Pilot: {autoPilotEnabled ? 'ON' : 'OFF'}</span>
                </button>
              )}
              {onToggleAutoPilot && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoPilotEnabled}
                  onClick={onToggleAutoPilot}
                  className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold transition-colors ${
                    autoPilotEnabled
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-slate-200 dark:bg-[#2e3238] text-slate-700 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-[#383d44]'
                  }`}
                >
                  {autoPilotEnabled ? 'Pause Pilot' : 'Turn ON'}
                </button>
              )}
            </div>
          )}
        </div>

        {/* SECTION 1: NEW SENDING (10 SLOTS) + ACTIVE SENDINGS SIDEBAR */}
        {section === 'sendings' && (
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-4 items-start">
            {/* LEFT PANEL: NEW SENDING */}
            <form
              onSubmit={handleCreateAndStartSending}
              className="rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] p-4 sm:p-5 space-y-4"
            >
              {/* Header row */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-[#32363c]">
                <div className="flex items-center gap-2">
                  <MailPlus className="w-4 h-4 text-[#646bd9]" />
                  <h1 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                    New sending
                  </h1>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onStartAllIcebreakers?.();
                    setSendingNotice('All icebreakers started across active profiles.');
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#646bd9] dark:text-[#8d94f5] hover:underline"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Start all icebreakers</span>
                </button>
              </div>

              {/* Selectors Row: Profile + Sending Type */}
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#373b42]">
                  <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-[#2d3138] text-[10px] font-bold text-slate-700 dark:text-slate-200">
                    CP
                  </span>
                  {selectedProfile?.avatar && (
                    <div className="w-6 h-6 rounded-full overflow-hidden shrink-0">
                      <SafeImage src={selectedProfile.avatar} alt={selectedProfile.name} />
                    </div>
                  )}
                  <select
                    value={profileId}
                    onChange={(e) => setProfileId(e.target.value)}
                    aria-label="Select profile for sending"
                    className="bg-transparent text-xs font-semibold text-slate-900 dark:text-white focus:outline-none pr-1"
                  >
                    <option value="all" className="bg-white dark:bg-[#24272b]">
                      All Profiles
                    </option>
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id} className="bg-white dark:bg-[#24272b]">
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#373b42]">
                  <Globe className="w-3.5 h-3.5 text-[#646bd9] shrink-0" />
                  <select
                    value={sendingType}
                    onChange={(e) => setSendingType(e.target.value)}
                    aria-label="Select sending type"
                    className="bg-transparent text-xs font-semibold text-slate-900 dark:text-white focus:outline-none pr-1"
                  >
                    {SENDING_TYPES.map((type) => (
                      <option key={type} value={type} className="bg-white dark:bg-[#24272b]">
                        {type}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Instruction text */}
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                A phrase or media is sent after a specific time interval. The time is randomly selected within the range specified for each field. The countdown starts from the moment the &ldquo;Send&rdquo; button is pressed.
              </p>

              {/* Message amount + Random/Sequential + AI Wand */}
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    Message amount
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAmountHelp((v) => !v)}
                    aria-label="Explain message amount"
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                  </button>
                </div>
                {showAmountHelp && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-[#1e2024] px-3 py-2 rounded-lg">
                    Random picks any filled message box each timer cycle. Sequential rotates from First to Tenth in order.
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={messageAmount}
                    onChange={(e) => setMessageAmount(e.target.value as 'random' | 'sequential')}
                    aria-label="Message selection mode"
                    className="min-h-[36px] px-3 rounded-lg bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#373b42] text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none"
                  >
                    <option value="random">Random</option>
                    <option value="sequential">Sequential</option>
                  </select>

                  {onGenerateAiCopy && (
                    <button
                      type="button"
                      disabled={bulkAiLoading}
                      onClick={handleBulkAiFill}
                      title="Fill empty slots with AI"
                      aria-label="Auto-fill message slots with AI"
                      className="min-h-[36px] min-w-[36px] px-2.5 rounded-lg bg-[#646bd9] hover:bg-[#575ec7] disabled:opacity-60 text-white inline-flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors"
                    >
                      <Wand2 className={`w-4 h-4 ${bulkAiLoading ? 'animate-spin' : ''}`} />
                      {bulkAiLoading && <span>Filling...</span>}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setUseAsianAbbr((v) => !v)}
                    className={`min-h-[36px] px-2.5 rounded-lg border text-[11px] font-medium ${
                      useAsianAbbr
                        ? 'bg-[#646bd9]/15 border-[#646bd9]/40 text-[#646bd9] dark:text-[#969cf7]'
                        : 'bg-slate-100 dark:bg-[#1e2024] border-slate-200 dark:border-[#373b42] text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Asian Abbr: {useAsianAbbr ? 'ON' : 'OFF'}
                  </button>

                  {filledCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setSlots(createEmptySlots())}
                      className="min-h-[36px] px-2.5 rounded-lg text-[11px] font-medium text-slate-500 hover:text-rose-500"
                    >
                      Clear ({filledCount})
                    </button>
                  )}
                </div>
              </div>

              {sendingNotice && (
                <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
                  <span>{sendingNotice}</span>
                  <button
                    type="button"
                    onClick={() => setSendingNotice(null)}
                    className="text-emerald-600 dark:text-emerald-400"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* 10-Slot 2-Column Grid (First .. Tenth) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {SLOT_LABELS.map((label, idx) => {
                  const slot = slots[idx];
                  const remaining = 300 - slot.text.length;
                  const isEmojiOpen = emojiPickerSlotIdx === idx;
                  const isSlotBusy = slotAiLoadingIdx === idx;

                  return (
                    <div key={label} className="space-y-1 relative">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        {label}
                      </label>
                      <div className="rounded-xl bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] focus-within:border-[#646bd9] transition-colors px-3 pt-2.5 pb-2 space-y-2">
                        <textarea
                          rows={2}
                          value={slot.text}
                          onChange={(e) => updateSlotText(idx, e.target.value)}
                          placeholder="Enter text..."
                          className="w-full min-h-[46px] bg-transparent text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 resize-none focus:outline-none"
                        />

                        {slot.mediaTitle && (
                          <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[#646bd9]/15 border border-[#646bd9]/30 text-[11px] text-[#646bd9] dark:text-[#969cf7]">
                            <ImageIcon className="w-3 h-3 shrink-0" />
                            <span className="truncate max-w-[160px]">{slot.mediaTitle}</span>
                            <button
                              type="button"
                              onClick={() => removeMediaFromSlot(idx)}
                              aria-label="Remove slot media"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        )}

                        {isEmojiOpen && (
                          <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-slate-200 dark:border-[#2e3238]">
                            {QUICK_EMOJIS.map((em) => (
                              <button
                                key={em}
                                type="button"
                                onClick={() => {
                                  updateSlotText(idx, `${slot.text}${em}`);
                                  setEmojiPickerSlotIdx(null);
                                }}
                                className="w-7 h-7 rounded hover:bg-slate-200 dark:hover:bg-[#2d3138] text-sm"
                              >
                                {em}
                              </button>
                            ))}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <div className="flex items-center gap-2 text-slate-400">
                            <button
                              type="button"
                              onClick={() => setMediaPickerSlotIdx(idx)}
                              title="Attach media"
                              aria-label={`Attach media to ${label}`}
                              className="hover:text-slate-700 dark:hover:text-slate-200"
                            >
                              <Paperclip className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEmojiPickerSlotIdx(isEmojiOpen ? null : idx)}
                              title="Insert emoji"
                              aria-label={`Insert emoji in ${label}`}
                              className="hover:text-slate-700 dark:hover:text-slate-200"
                            >
                              <Smile className="w-3.5 h-3.5" />
                            </button>
                            {onGenerateAiCopy && (
                              <button
                                type="button"
                                disabled={isSlotBusy}
                                onClick={() => handleSingleSlotAi(idx)}
                                title="Generate / rewrite this box with AI"
                                aria-label={`AI fill ${label}`}
                                className="hover:text-[#646bd9] dark:hover:text-[#8d94f5] disabled:opacity-50"
                              >
                                <Languages
                                  className={`w-3.5 h-3.5 ${isSlotBusy ? 'animate-spin text-[#646bd9]' : ''}`}
                                />
                              </button>
                            )}
                          </div>

                          <span className="text-[11px] font-mono tabular-nums text-slate-400">
                            {remaining}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Bottom Send Action Bar */}
              <div className="pt-3 border-t border-slate-200 dark:border-[#32363c] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-500 dark:text-slate-400">Interval:</label>
                  <select
                    value={intervalSec}
                    onChange={(e) => setIntervalSec(Number(e.target.value))}
                    className="min-h-[36px] px-2.5 rounded-lg bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#373b42] text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none"
                  >
                    <option value={45}>Fast (~0:45)</option>
                    <option value={120}>Medium (~2:00)</option>
                    <option value={244}>Standard (~4:04)</option>
                    <option value={360}>Slow (~6:00)</option>
                  </select>
                </div>

                <button
                  type="submit"
                  className="min-h-[42px] px-5 rounded-xl bg-[#646bd9] hover:bg-[#575ec7] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors"
                >
                  <Send className="w-4 h-4" />
                  <span>Send ({filledCount} phrases)</span>
                </button>
              </div>
            </form>

            {/* RIGHT SIDEBAR: ACTIVE SENDINGS */}
            <aside className="rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-[#32363c] flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Active sendings
                </h2>
                <button
                  type="button"
                  onClick={() => onToggleAllCampaigns?.(!anyCampaignActive)}
                  title={anyCampaignActive ? 'Pause all sendings' : 'Resume all sendings'}
                  aria-label={anyCampaignActive ? 'Pause all sendings' : 'Resume all sendings'}
                  className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-[#2d3138] hover:bg-slate-200 dark:hover:bg-[#383d44] text-slate-700 dark:text-slate-200"
                >
                  {anyCampaignActive ? (
                    <Pause className="w-3.5 h-3.5" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              {campaigns.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No active sendings yet. Add messages on the left and click Send.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-[#2e3238] max-h-[680px] overflow-y-auto">
                  {campaigns.map((camp) => {
                    const prof = profiles.find((p) => p.id === camp.profileId);
                    const hasMedia = Boolean(camp.slots?.some((s) => s.mediaId));
                    const timerLabel = formatCountdown(camp);
                    const tag = camp.tag || 'TT';
                    const isNl =
                      tag === 'NL' ||
                      (camp.sendingType || camp.audience || '').toLowerCase().includes('limit');

                    return (
                      <div
                        key={camp.id}
                        className="p-3.5 space-y-1.5 hover:bg-slate-50 dark:hover:bg-[#2a2d32] transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-[#34383e] text-[10px] font-bold text-slate-700 dark:text-slate-200 shrink-0">
                              {tag}
                            </span>
                            {prof?.avatar && (
                              <div className="w-6 h-6 rounded-full overflow-hidden shrink-0 border border-slate-200 dark:border-[#3c4149]">
                                <SafeImage src={prof.avatar} alt={prof.name} />
                              </div>
                            )}
                            <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {prof?.name.split(' ')[0] || camp.profileName.split(' ')[0]}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                            <span className="text-[11px] font-mono tabular-nums">
                              {timerLabel}
                            </span>
                            {isNl ? (
                              <Heart className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (camp.sendingType || '').toLowerCase().includes('icebreaker') ? (
                              <Globe className="w-3.5 h-3.5 text-[#646bd9]" />
                            ) : (
                              <Clock className="w-3.5 h-3.5" />
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                            {camp.previewText}
                          </p>
                          {hasMedia && <Paperclip className="w-3 h-3 text-slate-400 shrink-0" />}
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => onToggleCampaign(camp.id)}
                            className="inline-flex items-center gap-1.5 text-[11px] font-medium"
                          >
                            <span
                              className={`w-2 h-2 rounded-full ${
                                camp.active ? 'bg-emerald-500' : 'bg-slate-400'
                              }`}
                            />
                            <span
                              className={
                                camp.active
                                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                  : 'text-slate-500 dark:text-slate-400'
                              }
                            >
                              {camp.active
                                ? camp.sentCount > 0
                                  ? `ON · ${camp.sentCount} sent`
                                  : 'ON'
                                : `${camp.sentCount} successful sendings`}
                            </span>
                          </button>

                          <div className="flex items-center gap-2">
                            {camp.slots && camp.slots.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const nextSlots = createEmptySlots();
                                  camp.slots?.slice(0, 10).forEach((s, i) => {
                                    nextSlots[i] = {...s};
                                  });
                                  setSlots(nextSlots);
                                  if (camp.profileId) setProfileId(camp.profileId);
                                  if (camp.sendingType) setSendingType(camp.sendingType);
                                }}
                                className="text-[11px] text-[#646bd9] dark:text-[#8d94f5] hover:underline"
                              >
                                Edit
                              </button>
                            )}
                            {onDeleteCampaign && (
                              <button
                                type="button"
                                onClick={() => onDeleteCampaign(camp.id)}
                                aria-label={`Delete ${camp.title}`}
                                className="text-slate-400 hover:text-rose-500"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </aside>
          </div>
        )}

        {/* SECTION 2: LIVE DISPATCH TO TARGETS */}
        {section === 'dispatch' && (
          <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-4 items-start">
            <div className="rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Outreach Composer
                </h2>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {dispatchTargets.length} targets
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Profile (TU)
                  </label>
                  <select
                    value={dispatchProfileId}
                    onChange={(e) => setDispatchProfileId(e.target.value)}
                    className="w-full min-h-[38px] px-2.5 rounded-lg bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
                  >
                    <option value="all">All Profiles</option>
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name.split(' ')[0]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Target Filter
                  </label>
                  <select
                    value={dispatchAudience}
                    onChange={(e) =>
                      setDispatchAudience(
                        e.target.value as
                          | 'new_limits'
                          | 'for_follow_up'
                          | 'online'
                          | 'unanswered'
                          | 'saved'
                          | 'all'
                      )
                    }
                    className="w-full min-h-[38px] px-2.5 rounded-lg bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
                  >
                    <option value="new_limits">New limits</option>
                    <option value="for_follow_up">For Follow-Up (Online + Offline)</option>
                    <option value="online">Online now</option>
                    <option value="unanswered">Unanswered</option>
                    <option value="saved">Saved</option>
                    <option value="all">All dialogs</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Message (use {'{name}'} for client name)
                  </label>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400">
                    {dispatchText.length}/300
                  </span>
                </div>
                <textarea
                  rows={4}
                  value={dispatchText}
                  onChange={(e) => setDispatchText(e.target.value)}
                  placeholder="Write your outreach or generate with AI..."
                  className="w-full p-3 rounded-xl bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
                />
              </div>

              {onGenerateAiCopy && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setDispatchUseAsianAbbr((v) => !v)}
                      className={`min-h-[32px] px-2.5 rounded-lg border text-[11px] font-medium ${
                        dispatchUseAsianAbbr
                          ? 'bg-[#646bd9]/15 border-[#646bd9]/40 text-[#646bd9] dark:text-[#969cf7]'
                          : 'bg-slate-100 dark:bg-[#2b2e33] border-slate-200 dark:border-[#3a3e45] text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Asian Abbr: {dispatchUseAsianAbbr ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={dispatchAiLoading}
                      onClick={() => handleGenerateDispatchCopy('provo_nudge')}
                      className="min-h-[40px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                    >
                      <Flame className="w-3.5 h-3.5" />
                      <span>{dispatchAiLoading ? 'Writing...' : 'AI Provo'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={dispatchAiLoading}
                      onClick={() => handleGenerateDispatchCopy('icebreaker')}
                      className="min-h-[40px] px-3 rounded-xl bg-[#646bd9] hover:bg-[#575ec7] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{dispatchAiLoading ? 'Writing...' : 'AI Icebreaker'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] divide-y divide-slate-100 dark:divide-[#2e3238]">
              <div className="px-4 py-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#646bd9]" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Matching Dialogs
                  </h2>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Tap Send to deliver directly
                </span>
              </div>

              {dispatchTargets.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No dialogs match this filter yet. Try switching Target Filter to Online now or All dialogs.
                </div>
              ) : (
                dispatchTargets.slice(0, 30).map((conv) => {
                  const isSent = Boolean(sentIds[conv.id]);
                  const isBusy = sendingTargetId === conv.id;
                  const creatorAv = getProfileAvatar(conv.profileId);
                  return (
                    <div
                      key={conv.id}
                      className="px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="relative w-10 h-10 rounded-full overflow-hidden border border-slate-200 dark:border-[#3a3e45] shrink-0">
                          <SafeImage
                            src={conv.clientAvatar || creatorAv}
                            alt={conv.clientName}
                            fallbackText={conv.clientName}
                          />
                          {conv.isOnline && (
                            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#24272b]" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {conv.clientName}
                            <span className="ml-2 text-[11px] font-normal text-slate-500 dark:text-slate-400">
                              {getProfileName(conv.profileId).split(' ')[0]}
                            </span>
                          </p>
                          <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                            Chat: {conv.chatLimitsLeft ?? 0}/10 · Mail: {conv.mailLimitsLeft ?? 0}/2 ·{' '}
                            {conv.isOnline ? 'Online' : 'Offline'} · {conv.lastMessageTime}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {onOpenDialog && (
                          <button
                            type="button"
                            onClick={() => onOpenDialog(conv.id)}
                            className="min-h-[36px] px-3 rounded-lg bg-slate-100 dark:bg-[#2b2e33] hover:bg-slate-200 dark:hover:bg-[#34383e] text-xs font-medium text-slate-700 dark:text-slate-200"
                          >
                            Open
                          </button>
                        )}
                        {onSendDirect && (
                          <button
                            type="button"
                            disabled={!dispatchText.trim() || isBusy}
                            onClick={() => handleDispatchToContact(conv)}
                            className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 ${
                              isSent
                                ? 'bg-emerald-600 text-white'
                                : 'bg-[#646bd9] hover:bg-[#575ec7] text-white'
                            }`}
                          >
                            {isSent ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                <span>Sent</span>
                              </>
                            ) : (
                              <>
                                <Send className="w-3.5 h-3.5" />
                                <span>{isBusy ? 'Sending...' : 'Send'}</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* SECTION 3: MANAGE REPLIES */}
        {section === 'replies' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {quickReplies.map((qr) => (
              <div
                key={qr.id}
                className="rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <MessageSquareText className="w-4 h-4 text-[#646bd9] shrink-0" />
                    <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {qr.label}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">· {qr.category}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSlots((prev) => {
                          const emptyIdx = prev.findIndex((s) => !s.text.trim());
                          const targetIdx = emptyIdx >= 0 ? emptyIdx : 0;
                          return prev.map((s, i) =>
                            i === targetIdx ? {...s, text: qr.text.slice(0, 300)} : s
                          );
                        });
                        setSection('sendings');
                      }}
                      className="min-h-[32px] px-2.5 rounded-lg bg-[#646bd9]/15 text-xs font-semibold text-[#646bd9] dark:text-[#8d94f5]"
                    >
                      Use in Sending
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(qr.text);
                          setCopiedReplyId(qr.id);
                          setTimeout(() => setCopiedReplyId(null), 1500);
                        } catch {
                          // ignore
                        }
                      }}
                      className="min-h-[32px] px-2.5 rounded-lg bg-slate-100 dark:bg-[#2b2e33] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
                    >
                      {copiedReplyId === qr.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedReplyId === qr.id ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                </div>
                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {qr.text}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Vault Media Picker Modal for Sending Slot */}
      {mediaPickerSlotIdx !== null && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setMediaPickerSlotIdx(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg max-h-[80dvh] rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#24272b] border-t sm:border border-slate-200 dark:border-[#373b42] flex flex-col overflow-hidden pb-safe"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#32363c] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#646bd9]" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Attach Vault Media · {SLOT_LABELS[mediaPickerSlotIdx]}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setMediaPickerSlotIdx(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 grid grid-cols-2 gap-3">
              {mediaAssets.length === 0 ? (
                <p className="col-span-2 text-center py-8 text-xs text-slate-500 dark:text-slate-400">
                  No vault media loaded for the selected profile yet.
                </p>
              ) : (
                mediaAssets.map((asset) => (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => attachMediaToSlot(mediaPickerSlotIdx, asset)}
                    className="rounded-xl overflow-hidden bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] hover:border-[#646bd9] text-left transition-colors"
                  >
                    <div className="aspect-video bg-slate-200 dark:bg-[#2a2d32] overflow-hidden">
                      {asset.url ? (
                        <SafeImage src={asset.url} alt={asset.title} />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-400">
                          <ImageIcon className="w-6 h-6" />
                        </div>
                      )}
                    </div>
                    <div className="p-2.5">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {asset.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {asset.album}
                      </p>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
