import React, {useState, useRef, useEffect} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  FileText,
  Flame,
  Gift,
  Globe,
  Heart,
  Image as ImageIcon,
  Link2,
  Mail,
  MapPin,
  MessageSquare,
  MessageSquareText,
  Mic,
  PlusSquare,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Star,
  StickyNote,
  User,
  X,
} from 'lucide-react';
import {
  AiPresetType,
  AssignedProfile,
  AutoPilotPendingReply,
  ChatFilter,
  ChatMessage,
  Conversation,
  MediaAsset,
  ProfileMode,
  QuickReply,
  RuProfileDetails,
} from '../types';
import {formatPersonaSummary, GeneratedMailResult} from '../services/helperApi';
import {checkAntiMisleadPolicy, MAIL_SENDING_ENABLED} from '../utils/policyGuard';
import {MailComposerModal} from './MailComposerModal';
import {SafeImage} from './SafeImage';

interface MultichatViewProps {
  profiles: AssignedProfile[];
  conversations: Conversation[];
  quickReplies: QuickReply[];
  mediaAssets: MediaAsset[];
  selectedConversationId: string | null;
  hasMoreConversations?: boolean;
  loadingMore?: boolean;
  filterLoading?: boolean;
  profileLoading?: boolean;
  onLoadMoreConversations?: () => void;
  onFilterChange?: (filter: ChatFilter) => void;
  onRefreshProfile?: (conversationId: string) => void;
  onSelectConversation: (id: string | null) => void;
  onSendMessage: (conversationId: string, text: string, asset?: MediaAsset) => void;
  onToggleBookmark: (conversationId: string) => void;
  onUpdateNote: (conversationId: string, note: string) => void;
  onUpdateProfilePersona?: (profileId: string, patch: Partial<AssignedProfile>) => void;
  autoPilotEnabled?: boolean;
  autoPilotDraft?: string;
  autoPilotTyping?: AutoPilotPendingReply | null;
  onConsumeAutoPilotDraft?: (conversationId: string) => void;
  onOpenAutoPilot?: () => void;
  mediaLoading?: boolean;
  onSyncMedia?: (tuId: string) => Promise<void> | void;
  onFetchMailAndChatHistory?: (
    conversation: Conversation
  ) => Promise<{mailMessages: ChatMessage[]; chatMessages: ChatMessage[]}>;
  tuSyncLoading?: boolean;
  onSyncTuProfiles?: () => Promise<void> | void;
  onGenerateMail?: (params: {
    clientName: string;
    tuName: string;
    personaSummary?: string;
    profileSummary: string;
    lastConversation: string;
    mailConversation?: string;
    contextSource?: 'both' | 'mail' | 'chat';
    mailMode?: 'first' | 'followup';
    photoCount?: number;
    videoCount?: number;
    mediaTitles: string[];
    extraNote?: string;
    useAsianAbbr?: boolean;
  }) => Promise<GeneratedMailResult>;
  onSendMail?: (
    conversationId: string,
    mailBody: string,
    attachments: MediaAsset[],
    chatNotice?: string,
    subject?: string
  ) => Promise<void> | void;
  onGenerateAiCopy?: (params: {
    preset: AiPresetType;
    subCategory?: string;
    targetGift?: string;
    clientName: string;
    profileSummary: string;
    personaSummary?: string;
    lastConversation: string;
    extraNote?: string;
    useAsianAbbr?: boolean;
    humanStyle?: boolean;
    clientStatus?: 'online' | 'offline';
    charLimit?: number;
    isNewLimit?: boolean;
    profileMode?: ProfileMode;
    chatMode?: string;
    accountId?: string;
    singleReply?: boolean;
    avoidPhrases?: string[];
  }) => Promise<string>;
}

export const MultichatView: React.FC<MultichatViewProps> = ({
  profiles,
  conversations,
  quickReplies,
  mediaAssets,
  selectedConversationId,
  hasMoreConversations = false,
  loadingMore = false,
  filterLoading = false,
  profileLoading = false,
  onLoadMoreConversations,
  onFilterChange,
  onRefreshProfile,
  onSelectConversation,
  onSendMessage,
  onToggleBookmark,
  onUpdateNote,
  onUpdateProfilePersona,
  autoPilotEnabled = false,
  autoPilotDraft,
  autoPilotTyping,
  onConsumeAutoPilotDraft,
  onOpenAutoPilot,
  mediaLoading = false,
  onSyncMedia,
  tuSyncLoading = false,
  onSyncTuProfiles,
  onFetchMailAndChatHistory,
  onGenerateMail,
  onSendMail,
  onGenerateAiCopy,
}) => {
  const [selectedProfileId, setSelectedProfileId] = useState<string>('all');
  const [channelFilter, setChannelFilter] = useState<'all' | 'chat' | 'mail'>('all');
  const [filter, setFilter] = useState<ChatFilter>('active');
  const [onlineOnly, setOnlineOnly] = useState(false);
  const [compactView, setCompactView] = useState(false);
  const [taskTypeFilter, setTaskTypeFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [attachedAsset, setAttachedAsset] = useState<MediaAsset | null>(null);
  const [activeSheet, setActiveSheet] = useState<
    'none' | 'templates' | 'media' | 'notes' | 'profile' | 'ai'
  >('none');
  const [profileTab, setProfileTab] = useState<'client' | 'creator'>('client');
  const [ruModalTab, setRuModalTab] = useState<'basic' | 'gallery'>('basic');
  const [storyExpanded, setStoryExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [noteDraft, setNoteDraft] = useState('');
  const [aiPreset, setAiPreset] = useState<AiPresetType>('convo_reply');
  const [aiSubCategory, setAiSubCategory] = useState<string>('wink');
  const [aiTargetGift, setAiTargetGift] = useState<string>('Teddy Bear');
  const [profileMode, setProfileMode] = useState<ProfileMode>('auto');
  const [aiExtraNote, setAiExtraNote] = useState('');
  const [useAsianAbbr, setUseAsianAbbr] = useState(true);
  const [humanStyle, setHumanStyle] = useState(true);
  const [aiClientStatus, setAiClientStatus] = useState<'auto' | 'online' | 'offline'>('auto');
  const [aiCharLimit, setAiCharLimit] = useState<number>(124);
  const [aiLoading, setAiLoading] = useState(false);
  const [quickAiLoading, setQuickAiLoading] = useState(false);
  const [quickProvoLoading, setQuickProvoLoading] = useState(false);
  const [quickAiError, setQuickAiError] = useState<string | null>(null);
  const [aiOutput, setAiOutput] = useState('');
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiCopied, setAiCopied] = useState(false);
  const [mailComposerOpen, setMailComposerOpen] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const aiResultRef = useRef<HTMLDivElement | null>(null);

  const activeConversation = conversations.find((c) => c.id === selectedConversationId) || null;
  const activeProfile = activeConversation
    ? profiles.find((p) => p.id === activeConversation.profileId)
    : null;
  const isActiveNewLimit = Boolean(
    activeConversation?.isNewLimit ||
      activeConversation?.incomingLabel === 'New limits' ||
      filter === 'new_limits'
  );
  const isMailReadyConvo = Boolean(
    activeConversation &&
      (activeConversation.mailLimitsLeft ?? 0) >= 2 &&
      (activeConversation.messages.some((m) => m.sender === 'client') ||
        activeConversation.messages.length >= 2)
  );

  const openProfileSheet = (tab: 'client' | 'creator' = 'client') => {
    setProfileTab(tab);
    setRuModalTab('basic');
    setStoryExpanded(false);
    setActiveSheet('profile');
    if (
      tab === 'client' &&
      activeConversation &&
      onRefreshProfile &&
      (!activeConversation.profileDetails || activeConversation.chatLimitsLeft === undefined)
    ) {
      onRefreshProfile(activeConversation.id);
    }
  };

  useEffect(() => {
    const hasIncomingTasks = conversations.some((c) => c.isIncomingTask);
    if (!hasIncomingTasks) return;
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [conversations]);

  useEffect(() => {
    if (activeConversation) {
      setNoteDraft(activeConversation.note);
      messagesEndRef.current?.scrollIntoView({behavior: 'smooth'});
    }
  }, [activeConversation?.id, activeConversation?.messages.length]);

  useEffect(() => {
    if (activeConversation && autoPilotDraft && !draft.trim()) {
      setDraft(autoPilotDraft);
      onConsumeAutoPilotDraft?.(activeConversation.id);
    }
  }, [activeConversation?.id, autoPilotDraft]);

  useEffect(() => {
    setAiOutput('');
    setAiError(null);
    setQuickAiError(null);
    if (
      activeConversation?.isNewLimit ||
      activeConversation?.incomingLabel === 'New limits' ||
      filter === 'new_limits'
    ) {
      setAiPreset('provo_nudge');
      setAiSubCategory('teasing');
    } else {
      setAiPreset('convo_reply');
    }
  }, [activeConversation?.id]);

  useEffect(() => {
    if (activeSheet === 'ai' && (aiOutput || aiError)) {
      const timer = setTimeout(() => {
        aiResultRef.current?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [activeSheet, aiOutput, aiError]);

  const formatProfileSummary = (details?: RuProfileDetails, conv?: Conversation | null) => {
    if (!details && !conv) return '';
    const lines: string[] = [];
    if (details?.age) lines.push(`Age: ${details.age}`);
    const loc = [details?.city, details?.country].filter(Boolean).join(', ');
    if (loc) lines.push(`Location: ${loc}`);
    if (details?.occupation) lines.push(`Work / Occupation: ${details.occupation}`);
    if (details?.education) lines.push(`Education: ${details.education}`);
    if (details?.maritalStatus) lines.push(`Status: ${details.maritalStatus}`);
    if (details?.hobbies?.length) lines.push(`Interests: ${details.hobbies.join(', ')}`);
    if (details?.movieGenres?.length) lines.push(`Movies: ${details.movieGenres.join(', ')}`);
    if (details?.musicGenres?.length) lines.push(`Music: ${details.musicGenres.join(', ')}`);
    if (details?.goals?.length) lines.push(`Goals: ${details.goals.join(', ')}`);
    if (details?.about) lines.push(`Bio / About: ${details.about}`);
    if (conv?.note) lines.push(`Operator Notes: ${conv.note}`);
    return lines.join('\n');
  };

  type ParsedAiEntry =
    | {kind: 'header'; text: string}
    | {kind: 'item'; text: string};

  const parseAiEntries = (raw: string): ParsedAiEntry[] => {
    if (!raw.trim() || aiPreset === 'mail' || aiPreset === 'convo_reply') return [];
    const lines = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const entries: ParsedAiEntry[] = [];
    for (const line of lines) {
      const catMatch = line.match(/^\[CATEGORY:\s*(.+?)\]$/i);
      if (catMatch) {
        entries.push({kind: 'header', text: catMatch[1].trim()});
        continue;
      }
      const numMatch = line.match(/^\d+[.)]\s+(.+)$/);
      if (numMatch?.[1]?.trim()) {
        entries.push({kind: 'item', text: numMatch[1].trim()});
      }
    }
    const itemCount = entries.filter((e) => e.kind === 'item').length;
    return itemCount >= 2 ? entries : [];
  };

  const resolvedClientStatus: 'online' | 'offline' =
    aiClientStatus === 'auto'
      ? activeConversation?.isOnline
        ? 'online'
        : 'offline'
      : aiClientStatus;

  const handleGenerateAi = async () => {
    if (!activeConversation || !onGenerateAiCopy || aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const recentMsgs = activeConversation.messages
        .slice(-20)
        .map((m) => `${m.sender === 'operator' ? 'You' : activeConversation.clientName}: ${m.text}`)
        .join('\n');
      const recentOpAvoid = [
        ...activeConversation.messages
          .filter((m) => m.sender === 'operator')
          .slice(-6)
          .map((m) => m.text),
        ...(aiOutput ? [aiOutput] : []),
      ].filter((t) => Boolean(t?.trim()));
      const clampedLimit = Math.min(500, Math.max(20, Number(aiCharLimit) || 125));
      const result = await onGenerateAiCopy({
        preset: aiPreset,
        subCategory:
          aiPreset === 'wink_like' || aiPreset === 'mood_provo' || aiPreset === 'provo_nudge'
            ? aiSubCategory
            : undefined,
        targetGift: aiPreset === 'gift_pitch' ? aiTargetGift : undefined,
        clientName: activeConversation.clientName,
        profileSummary: formatProfileSummary(activeConversation.profileDetails, activeConversation),
        personaSummary: formatPersonaSummary(activeProfile, profileMode),
        lastConversation: recentMsgs,
        extraNote: aiExtraNote,
        useAsianAbbr,
        humanStyle: aiPreset !== 'mail' ? humanStyle : false,
        clientStatus: resolvedClientStatus,
        charLimit: aiPreset !== 'mail' ? clampedLimit : undefined,
        isNewLimit: isActiveNewLimit,
        profileMode: aiPreset === 'provo_nudge' ? profileMode : undefined,
        chatMode: profileMode,
        accountId: activeProfile?.id || activeConversation.profileId,
        avoidPhrases: recentOpAvoid,
      });
      setAiOutput(result);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to generate AI message.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleQuickConvoReply = async () => {
    if (!activeConversation || !onGenerateAiCopy || quickAiLoading) return;
    setQuickAiLoading(true);
    setQuickAiError(null);
    try {
      const recentMsgs = activeConversation.messages
        .slice(-20)
        .map((m) => `${m.sender === 'operator' ? 'You' : activeConversation.clientName}: ${m.text}`)
        .join('\n');
      const recentOpAvoid = activeConversation.messages
        .filter((m) => m.sender === 'operator')
        .slice(-6)
        .map((m) => m.text)
        .filter((t) => Boolean(t?.trim()));
      const clampedLimit = Math.min(500, Math.max(20, Number(aiCharLimit) || 125));
      const result = await onGenerateAiCopy({
        preset: 'convo_reply',
        clientName: activeConversation.clientName,
        profileSummary: formatProfileSummary(activeConversation.profileDetails, activeConversation),
        personaSummary: formatPersonaSummary(activeProfile, profileMode),
        lastConversation: recentMsgs,
        useAsianAbbr,
        humanStyle,
        clientStatus: activeConversation.isOnline ? 'online' : 'offline',
        charLimit: clampedLimit,
        chatMode: profileMode,
        accountId: activeProfile?.id || activeConversation.profileId,
        avoidPhrases: recentOpAvoid,
      });
      const cleaned = result.replace(/^\d+[.)]\s+/, '').trim();
      if (cleaned) {
        setDraft(cleaned);
      }
    } catch (err) {
      setQuickAiError(err instanceof Error ? err.message : 'AI reply failed.');
    } finally {
      setQuickAiLoading(false);
    }
  };

  const handleQuickProvoNewLimit = async () => {
    if (!activeConversation || !onGenerateAiCopy || quickProvoLoading) return;
    setQuickProvoLoading(true);
    setQuickAiError(null);
    try {
      const recentMsgs = activeConversation.messages
        .slice(-20)
        .map((m) => `${m.sender === 'operator' ? 'You' : activeConversation.clientName}: ${m.text}`)
        .join('\n');
      const recentOpAvoid = activeConversation.messages
        .filter((m) => m.sender === 'operator')
        .slice(-6)
        .map((m) => m.text)
        .filter((t) => Boolean(t?.trim()));
      const clampedLimit = Math.min(500, Math.max(20, Number(aiCharLimit) || 125));
      const result = await onGenerateAiCopy({
        preset: 'provo_nudge',
        subCategory: aiSubCategory === 'bold_flirt' || aiSubCategory === 'playful_dare' ? aiSubCategory : 'teasing',
        clientName: activeConversation.clientName,
        profileSummary: formatProfileSummary(activeConversation.profileDetails, activeConversation),
        personaSummary: formatPersonaSummary(activeProfile, profileMode),
        lastConversation: recentMsgs,
        useAsianAbbr,
        humanStyle,
        clientStatus: activeConversation.isOnline ? 'online' : 'offline',
        charLimit: clampedLimit,
        isNewLimit: true,
        profileMode,
        chatMode: profileMode,
        accountId: activeProfile?.id || activeConversation.profileId,
        singleReply: true,
        avoidPhrases: recentOpAvoid,
      });
      const cleaned = result.replace(/^\d+[.)]\s+/, '').trim();
      if (cleaned) {
        setDraft(cleaned);
      }
    } catch (err) {
      setQuickAiError(err instanceof Error ? err.message : 'Provo generation failed.');
    } finally {
      setQuickProvoLoading(false);
    }
  };

  const incomingTasks = conversations.filter((conv) => {
    if (!conv.isIncomingTask) return false;
    if (conv.taskExpiresAt !== undefined && conv.taskExpiresAt <= nowMs) return false;
    if (taskTypeFilter === 'new_limits') {
      return Boolean(conv.isNewLimit || conv.incomingLabel === 'New limits');
    }
    if (taskTypeFilter === 'mail') return conv.channel === 'mail';
    if (taskTypeFilter === 'chat') return conv.channel !== 'mail' && !conv.isNewLimit;
    if (taskTypeFilter === 'wink') {
      return (
        (conv.incomingLabel || '').toLowerCase().includes('wink') ||
        (conv.incomingLabel || '').toLowerCase().includes('like')
      );
    }
    if (taskTypeFilter === 'vip_premium') {
      return Boolean(conv.isVip || conv.isPremium);
    }
    return true;
  });

  const formatLiveTaskTimer = (task: Conversation) => {
    if (typeof task.taskExpiresAt === 'number') {
      const totalSec = Math.max(0, Math.floor((task.taskExpiresAt - nowMs) / 1000));
      const hrs = Math.floor(totalSec / 3600);
      const mins = Math.floor((totalSec % 3600) / 60);
      const secs = totalSec % 60;
      if (hrs > 0) {
        return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      }
      return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    if (typeof task.taskCreatedAtMs === 'number' && task.taskCreatedAtMs > 0) {
      const elapsedSec = Math.max(0, Math.floor((nowMs - task.taskCreatedAtMs) / 1000));
      const hrs = Math.floor(elapsedSec / 3600);
      const mins = Math.floor((elapsedSec % 3600) / 60);
      const secs = elapsedSec % 60;
      if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, '0')}m`;
      return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return task.taskTimer || task.taskIncomingTime || task.lastMessageTime;
  };

  const formatTaskArrivalTime = (task: Conversation) => {
    if (task.taskIncomingTime && task.taskIncomingTime !== 'Now') {
      return task.taskIncomingTime;
    }
    if (typeof task.taskCreatedAtMs === 'number' && task.taskCreatedAtMs > 0) {
      return new Date(task.taskCreatedAtMs).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    }
    return task.lastMessageTime;
  };

  const filteredConversations = conversations.filter((conv) => {
    if (selectedProfileId !== 'all' && conv.profileId !== selectedProfileId) return false;
    if (channelFilter !== 'all' && (conv.channel ?? 'chat') !== channelFilter) return false;
    if (onlineOnly && !conv.isOnline) return false;

    if (filter === 'active' && conv.isBlocked) return false;
    if (filter === 'vip' && !conv.isVip && !conv.clientTier.toLowerCase().includes('vip')) return false;
    if (filter === 'premium' && !conv.isPremium && !conv.clientTier.toLowerCase().includes('premium')) return false;
    if ((filter === 'saved' || filter === 'bookmarked') && !conv.isBookmarked) return false;
    if (
      filter === 'unanswered' &&
      !conv.isUnanswered &&
      conv.unreadCount === 0 &&
      conv.messages[conv.messages.length - 1]?.sender !== 'client'
    ) {
      return false;
    }
    if (
      filter === 'new_limits' &&
      !conv.isNewLimit &&
      conv.incomingLabel !== 'New limits' &&
      conv.clientTier !== 'New limits'
    ) {
      return false;
    }
    if (filter === 'gift_eligible' && !conv.isGiftEligible && conv.totalSpent === 0) return false;
    if (
      filter === 'tu_history' &&
      !conv.isTuHistory &&
      !conv.messages.some((m) => m.sender === 'operator')
    ) {
      return false;
    }
    if (filter === 'ru_24' && !conv.isRu24 && !conv.isOnline) return false;
    if (
      filter === 'manually_sent' &&
      !conv.isManuallySent &&
      conv.messages[conv.messages.length - 1]?.sender !== 'operator'
    ) {
      return false;
    }
    if (filter === 'blocked' && !conv.isBlocked) return false;
    if (filter === 'incoming' && !conv.isIncomingTask && conv.unreadCount === 0) return false;
    if (filter === 'unread' && conv.unreadCount === 0) return false;
    if (filter === 'online' && !conv.isOnline) return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const lastMsg = conv.messages[conv.messages.length - 1]?.text.toLowerCase() || '';
      return (
        conv.clientName.toLowerCase().includes(q) ||
        conv.clientHandle.toLowerCase().includes(q) ||
        (conv.ruId || '').toLowerCase().includes(q) ||
        lastMsg.includes(q)
      );
    }
    return true;
  });

  const isMailSendingBlocked = !MAIL_SENDING_ENABLED && activeConversation?.channel === 'mail';

  const handleSend = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeConversation || isMailSendingBlocked) return;
    if (!draft.trim() && !attachedAsset) return;
    onSendMessage(activeConversation.id, draft.trim(), attachedAsset || undefined);
    setDraft('');
    setAttachedAsset(null);
  };

  const profileMedia = activeConversation
    ? mediaAssets.filter((m) => m.profileId === activeConversation.profileId)
    : mediaAssets;

  const getProfileName = (profileId: string) =>
    profiles.find((p) => p.id === profileId)?.name || 'Profile';

  const getProfileAvatar = (profileId: string) =>
    profiles.find((p) => p.id === profileId)?.avatar;

  return (
    <div className="flex-1 flex flex-col lg:grid lg:grid-cols-[250px_1fr_340px] min-h-0 h-full">
      {/* LEFT COLUMN (DESKTOP): TASKS QUEUE */}
      <aside className="hidden lg:flex flex-col min-h-0 h-full border-r border-slate-200 dark:border-[#2e3238] bg-slate-50 dark:bg-[#1e2024] p-3 space-y-3 overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Tasks</h2>
          <select
            value={taskTypeFilter}
            onChange={(e) => setTaskTypeFilter(e.target.value)}
            aria-label="Filter task types"
            className="min-h-[32px] px-2 rounded-lg bg-white dark:bg-[#2a2d32] border border-slate-200 dark:border-[#373b42] text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
          >
            <option value="all">8 types selected</option>
            <option value="new_limits">New limits</option>
            <option value="chat">Chat messages</option>
            <option value="mail">Mail letters</option>
            <option value="wink">Likes &amp; winks</option>
            <option value="vip_premium">VIP &amp; Premium</option>
          </select>
        </div>

        {incomingTasks.length === 0 ? (
          <div className="rounded-xl bg-white dark:bg-[#2a2d32] border border-slate-200 dark:border-[#363a40] p-5 text-center space-y-3">
            <div className="space-y-1">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                No tasks at the moment!
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Head over to the dialogs to continue working.
              </p>
            </div>
            <div className="w-9 h-9 rounded-full bg-slate-100 dark:bg-[#202327] border border-slate-200 dark:border-[#363a40] mx-auto flex items-center justify-center text-slate-500 dark:text-slate-400">
              <Check className="w-4 h-4" />
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {incomingTasks.map((task) => {
              const isSelected = task.id === selectedConversationId;
              const isNewLimitTask = Boolean(task.isNewLimit || task.incomingLabel === 'New limits');
              const creatorAvatar = getProfileAvatar(task.profileId);

              return (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => onSelectConversation(task.id)}
                  className={`w-full text-left p-3 rounded-xl border transition-all space-y-2.5 ${
                    isNewLimitTask
                      ? isSelected
                        ? 'bg-emerald-50 dark:bg-gradient-to-r dark:from-[#215742] dark:via-[#262b30] dark:to-[#24272b] border-emerald-500 ring-1 ring-emerald-500/40'
                        : 'bg-emerald-50/70 dark:bg-gradient-to-r dark:from-[#1b4636]/90 dark:via-[#26292e] dark:to-[#24272b] border-emerald-200 dark:border-emerald-500/30 hover:border-emerald-500/60'
                      : isSelected
                      ? 'bg-[#646bd9]/15 border-[#646bd9]'
                      : 'bg-white dark:bg-[#26292e] border-slate-200 dark:border-[#34383e] hover:bg-slate-50 dark:hover:bg-[#2c3036]'
                  }`}
                >
                  {/* Top row: Icon + Task Type label on left, Timer pill on right */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 dark:text-slate-100 min-w-0 truncate">
                      <PlusSquare
                        className={`w-4 h-4 shrink-0 ${
                          isNewLimitTask ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#646bd9]'
                        }`}
                      />
                      <span className="truncate">{task.incomingLabel || 'Incoming'}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-200/70 dark:bg-black/30 text-[11px] font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-100 shrink-0">
                      <span>{formatLiveTaskTimer(task)}</span>
                      <Clock className="w-3 h-3 text-slate-500 dark:text-slate-300" />
                    </span>
                  </div>

                  {/* Bottom row: Dual circular avatars + Client name & Creator name */}
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex items-center shrink-0">
                      {creatorAvatar && (
                        <div className="w-8 h-8 rounded-full overflow-hidden border border-slate-200 dark:border-[#3a3e45] -mr-2 z-0">
                          <SafeImage src={creatorAvatar} alt={getProfileName(task.profileId)} />
                        </div>
                      )}
                      <div className="w-8 h-8 rounded-full overflow-hidden border-2 border-white dark:border-[#25282d] z-10 bg-slate-200 dark:bg-[#32363c]">
                        <SafeImage
                          src={task.clientAvatar}
                          alt={task.clientName}
                          fallbackText={task.clientName}
                        />
                      </div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {task.clientName}
                      </p>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                        <span className="truncate">
                          {getProfileName(task.profileId).split(' ')[0]}
                        </span>
                        <span className="font-mono tabular-nums text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                          In {formatTaskArrivalTime(task)}
                        </span>
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </aside>

      {/* CENTER COLUMN: ACTIVE CONVERSATION THREAD */}
      <section
        className={`${
          selectedConversationId ? 'flex' : 'hidden lg:flex'
        } flex-col min-h-0 h-full bg-slate-50 dark:bg-[#1b1d20]`}
      >
        {!activeConversation ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <div className="w-12 h-12 rounded-2xl bg-slate-200/70 dark:bg-[#26292e] flex items-center justify-center text-slate-400 mb-3">
              <MessageSquareText className="w-6 h-6" />
            </div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Select a dialog to reply
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-xs">
              Pick a client from Dialogs on the right or incoming Tasks on the left.
            </p>
          </div>
        ) : (
          <>
            {/* Dual-Side Thread Header Bar */}
            <header className="px-3 lg:px-4 py-2 bg-white dark:bg-[#24272b] border-b border-slate-200 dark:border-[#32363c] shrink-0 space-y-2">
              <div className="flex items-center justify-between gap-2">
                {/* Left: Clickable Client Profile */}
                <div className="flex items-center gap-1.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => onSelectConversation(null)}
                    aria-label="Back to dialogs"
                    className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#31353b] shrink-0"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openProfileSheet('client')}
                    title="View client profile info"
                    className="flex items-center gap-2.5 min-w-0 px-2 py-1 rounded-xl hover:bg-slate-100 dark:hover:bg-[#2f3339] border border-transparent hover:border-slate-200 dark:hover:border-[#3e434b] transition-colors text-left"
                  >
                    <div className="relative w-9 h-9 rounded-full overflow-hidden shrink-0 border border-slate-200 dark:border-[#3a3e45]">
                      <SafeImage
                        src={activeConversation.clientAvatar || getProfileAvatar(activeConversation.profileId)}
                        alt={activeConversation.clientName}
                        fallbackText={activeConversation.clientName}
                      />
                      {activeConversation.isOnline && (
                        <span
                          aria-label="Online"
                          className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#24272b]"
                        />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {activeConversation.profileDetails?.name || activeConversation.clientName}
                          {activeConversation.profileDetails?.age
                            ? `, ${activeConversation.profileDetails.age}`
                            : ''}
                        </h2>
                      </div>
                      <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                        {activeConversation.ruId || activeConversation.clientHandle}
                        {activeConversation.profileDetails?.country
                          ? ` · ${activeConversation.profileDetails.country}`
                          : ''}
                      </p>
                    </div>
                  </button>
                </div>

                {/* Right: Clickable Assigned Creator Profile + Info Icon */}
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => openProfileSheet('creator')}
                    title="View assigned profile info"
                    className="hidden sm:flex items-center gap-2.5 px-2 py-1 rounded-xl hover:bg-slate-100 dark:hover:bg-[#2f3339] border border-transparent hover:border-slate-200 dark:hover:border-[#3e434b] transition-colors text-right shrink-0"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {activeProfile?.name || 'Assigned Profile'}
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                        {activeProfile?.id || activeConversation.tuId || activeConversation.profileId}
                      </p>
                    </div>
                    {activeProfile?.avatar && (
                      <div className="w-9 h-9 rounded-full overflow-hidden border border-slate-200 dark:border-[#3a3e45] shrink-0">
                        <SafeImage src={activeProfile.avatar} alt={activeProfile.name} />
                      </div>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => openProfileSheet('client')}
                    aria-label="Client profile info"
                    title="Client Profile Info"
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-[#2f3339] text-slate-600 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#383d44] border border-slate-200 dark:border-[#3e434b]"
                  >
                    <User className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Sub-header Toolbar Row (Mails/Messages Left Counters + Action Cluster) */}
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-[#2e3238]">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (onGenerateMail && onSendMail) {
                        setMailComposerOpen(true);
                      } else {
                        setAiPreset('mail');
                        setActiveSheet('ai');
                      }
                    }}
                    title="Mail credits left (2 max · resets back to 2 when RU replies) · Open AI Mail Composer"
                    className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-mono tabular-nums inline-flex items-center gap-1.5 transition-colors ${
                      (activeConversation.mailLimitsLeft ?? 0) >= 2
                        ? 'bg-rose-500/15 border-rose-500/50 text-rose-600 dark:text-rose-300 font-semibold'
                        : activeConversation.channel === 'mail'
                        ? 'bg-rose-500/10 border-rose-500/40 text-rose-500 dark:text-rose-400'
                        : 'bg-slate-50 dark:bg-[#2b2e33] border-slate-200 dark:border-[#3a3e45] text-rose-500 dark:text-rose-400 hover:bg-slate-100 dark:hover:bg-[#32363c]'
                    }`}
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>{activeConversation.mailLimitsLeft ?? 0}/2</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSheet('templates')}
                    title="Chat messages left (10 max · resets back to 10 when RU replies)"
                    className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-mono tabular-nums inline-flex items-center gap-1.5 transition-colors ${
                      (activeConversation.chatLimitsLeft ?? 0) > 0
                        ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                        : 'bg-slate-50 dark:bg-[#2b2e33] border-slate-200 dark:border-[#3a3e45] text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>{activeConversation.chatLimitsLeft ?? 0}/10</span>
                  </button>
                  {activeConversation.totalSpent > 0 && (
                    <span className="hidden sm:inline-flex items-center px-2 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      ${activeConversation.totalSpent}
                    </span>
                  )}
                  {activeConversation.isIncomingTask && (
                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-amber-500/12 border border-amber-500/30 text-[11px] font-mono tabular-nums text-amber-700 dark:text-amber-300 shrink-0">
                      <Clock className="w-3 h-3 shrink-0" />
                      <span>
                        In {formatTaskArrivalTime(activeConversation)} ·{' '}
                        {formatLiveTaskTimer(activeConversation)}
                      </span>
                    </span>
                  )}
                </div>

                {/* Action Icon Cluster */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onToggleBookmark(activeConversation.id)}
                    aria-label={activeConversation.isBookmarked ? 'Remove bookmark' : 'Save dialog'}
                    title={activeConversation.isBookmarked ? 'Saved' : 'Save dialog'}
                    className={`min-h-[44px] min-w-[44px] lg:min-h-[34px] lg:min-w-[34px] flex items-center justify-center rounded-lg border transition-colors ${
                      activeConversation.isBookmarked
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-500'
                        : 'bg-slate-50 dark:bg-[#2b2e33] border-slate-200 dark:border-[#3a3e45] text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#32363c]'
                    }`}
                  >
                    <Star
                      className="w-4 h-4"
                      fill={activeConversation.isBookmarked ? 'currentColor' : 'none'}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSheet('notes')}
                    aria-label="Client notes"
                    title="Client Notes"
                    className={`min-h-[44px] min-w-[44px] lg:min-h-[34px] lg:min-w-[34px] flex items-center justify-center rounded-lg border transition-colors ${
                      activeConversation.note
                        ? 'bg-[#646bd9]/15 border-[#646bd9]/50 text-[#646bd9] dark:text-[#8d94f5]'
                        : 'bg-slate-50 dark:bg-[#2b2e33] border-slate-200 dark:border-[#3a3e45] text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#32363c]'
                    }`}
                  >
                    <StickyNote className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSheet('media')}
                    aria-label="Attach vault media"
                    title="Attach Vault Media"
                    className="min-h-[44px] min-w-[44px] lg:min-h-[34px] lg:min-w-[34px] flex items-center justify-center rounded-lg border bg-slate-50 dark:bg-[#2b2e33] border-slate-200 dark:border-[#3a3e45] text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#32363c]"
                  >
                    <ImageIcon className="w-4 h-4" />
                  </button>
                  {onOpenAutoPilot && (
                    <button
                      type="button"
                      onClick={onOpenAutoPilot}
                      aria-label="Auto Pilot settings"
                      title="Auto Pilot (Optional)"
                      className={`min-h-[44px] lg:min-h-[34px] px-2.5 flex items-center justify-center gap-1 rounded-lg border text-xs font-semibold transition-colors ${
                        autoPilotEnabled
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                          : 'bg-slate-50 dark:bg-[#2b2e33] border-slate-200 dark:border-[#3a3e45] text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#32363c]'
                      }`}
                    >
                      <Bot className={`w-3.5 h-3.5 ${autoPilotEnabled ? 'animate-pulse' : ''}`} />
                      <span className="hidden md:inline">
                        {autoPilotEnabled ? 'Pilot ON' : 'Pilot'}
                      </span>
                    </button>
                  )}
                  {onGenerateAiCopy && (
                    <button
                      type="button"
                      onClick={() => setActiveSheet('ai')}
                      aria-label="Open AI Writer"
                      title="AI Writer"
                      className="min-h-[44px] lg:min-h-[34px] px-3 lg:px-2.5 flex items-center justify-center gap-1 rounded-lg border bg-[#646bd9]/15 border-[#646bd9]/40 text-[#646bd9] dark:text-[#969cf7] hover:bg-[#646bd9]/25 text-xs font-semibold"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">AI</span>
                    </button>
                  )}
                </div>
              </div>
            </header>

            {/* Messages Scroll Area */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
              {/* Presence Status Pill */}
              <div className="flex justify-center">
                <span className="px-3 py-1 rounded-md bg-slate-200/70 dark:bg-[#2b2e33] text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  {activeConversation.isOnline ? 'Online now' : 'Last seen recently'}
                </span>
              </div>

              {/* TODAY Divider */}
              <div className="flex items-center gap-3 py-1">
                <div className="flex-1 h-px bg-slate-200 dark:bg-[#2e3238]" />
                <span className="px-2.5 py-0.5 rounded bg-slate-200/70 dark:bg-[#2b2e33] text-[10px] font-semibold tracking-wider text-slate-600 dark:text-slate-300">
                  TODAY
                </span>
                <div className="flex-1 h-px bg-slate-200 dark:bg-[#2e3238]" />
              </div>

              {activeConversation.messages.map((msg) => {
                const isOperator = msg.sender === 'operator';
                return (
                  <div
                    key={msg.id}
                    className={`flex items-end gap-2 ${isOperator ? 'justify-end' : 'justify-start'}`}
                  >
                    {isOperator && (
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 inline-flex items-center gap-1 shrink-0 pb-1">
                        <span>{msg.timestamp}</span>
                        <span aria-hidden="true">·</span>
                        <CheckCheck className="w-3.5 h-3.5 text-slate-400" />
                      </span>
                    )}

                    <div
                      className={`max-w-[78%] sm:max-w-[68%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                        isOperator
                          ? 'bg-[#646bd9] text-white rounded-br-sm'
                          : 'bg-white dark:bg-[#2b2e33] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-[#363a40] rounded-bl-sm'
                      }`}
                    >
                      {msg.media && (
                        <div
                          className={`mb-2 rounded-xl overflow-hidden ${
                            isOperator
                              ? 'bg-black/20'
                              : 'bg-slate-100 dark:bg-[#22252a]'
                          }`}
                        >
                          {msg.media.url ? (
                            <div className="w-52 h-36">
                              <SafeImage src={msg.media.url} alt={msg.media.title} />
                            </div>
                          ) : null}
                          <div className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                            <span className="inline-flex items-center gap-1.5 font-medium truncate">
                              {msg.media.type === 'gift' ? (
                                <Gift className="w-3.5 h-3.5 shrink-0" />
                              ) : msg.media.type === 'audio' ? (
                                <Mic className="w-3.5 h-3.5 shrink-0" />
                              ) : (
                                <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                              )}
                              <span className="truncate">{msg.media.title}</span>
                            </span>
                            {msg.media.price !== undefined && (
                              <span className="font-mono tabular-nums shrink-0">
                                ${msg.media.price}
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {msg.text && <p className="whitespace-pre-wrap break-words">{msg.text}</p>}
                    </div>

                    {!isOperator && (
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0 pb-1">
                        {msg.timestamp}
                      </span>
                    )}
                  </div>
                );
              })}
              {autoPilotTyping && autoPilotTyping.conversationId === activeConversation.id && (
                <div className="flex items-end justify-end gap-2">
                  <div className="max-w-[78%] sm:max-w-[68%] rounded-2xl rounded-br-sm px-3.5 py-2 text-xs bg-emerald-500/15 border border-emerald-500/35 text-emerald-800 dark:text-emerald-200 inline-flex items-center gap-2">
                    <Bot className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 animate-pulse shrink-0" />
                    <span>
                      {autoPilotTyping.profileName.split(' ')[0]} is typing... (auto-sending in{' '}
                      {autoPilotTyping.delaySeconds}s)
                    </span>
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Attached Media Draft Preview */}
            {attachedAsset && (
              <div className="mx-3 mb-2 p-2.5 rounded-xl bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#3a3e45] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 rounded-lg overflow-hidden shrink-0 bg-slate-100 dark:bg-[#22252a] flex items-center justify-center">
                    {attachedAsset.url ? (
                      <SafeImage src={attachedAsset.url} alt={attachedAsset.title} />
                    ) : (
                      <Mic className="w-4 h-4 text-slate-500" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {attachedAsset.title}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {attachedAsset.album} · ${attachedAsset.price ?? 0}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAttachedAsset(null)}
                  aria-label="Remove attachment"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Helper App Composer */}
            <form
              onSubmit={handleSend}
              className="p-2.5 lg:px-4 lg:pb-3 pb-safe bg-white dark:bg-[#1b1d20] border-t border-slate-200 dark:border-[#2e3238] shrink-0 space-y-2"
            >
              {quickAiError && (
                <div className="px-3 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-[11px] text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
                  <span className="truncate">{quickAiError}</span>
                  <button
                    type="button"
                    onClick={() => setQuickAiError(null)}
                    className="font-semibold underline shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {/* New limits Profile-Mode Provo Quick Bar */}
              {isActiveNewLimit && onGenerateAiCopy && (
                <div className="px-2.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-[#1b362b] border border-emerald-200 dark:border-emerald-500/30 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
                      <Flame className="w-3.5 h-3.5" />
                      <span>New limits</span>
                    </span>
                    <select
                      value={profileMode}
                      onChange={(e) => setProfileMode(e.target.value as ProfileMode)}
                      aria-label="Profile mode for provo"
                      className="min-h-[30px] px-2 rounded-lg bg-white dark:bg-[#22272d] border border-emerald-200 dark:border-emerald-500/30 text-[11px] font-medium text-slate-800 dark:text-slate-100 focus:outline-none"
                    >
                      <option value="auto">Mode: Auto (Read Profile)</option>
                      <option value="romantic">Mode: Romantic</option>
                      <option value="playful">Mode: Playful Tease</option>
                      <option value="bold">Mode: Bold Flirt</option>
                      <option value="curious">Mode: Curious Hook</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    disabled={quickProvoLoading}
                    onClick={handleQuickProvoNewLimit}
                    className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Flame className={`w-3.5 h-3.5 ${quickProvoLoading ? 'animate-spin' : ''}`} />
                    <span>{quickProvoLoading ? 'Reading Profile...' : 'Provo (Profile)'}</span>
                  </button>
                </div>
              )}

              {/* 2+ Mail Limit & Responsive Convo Quick AI Mail Bar */}
              {MAIL_SENDING_ENABLED && isMailReadyConvo && onGenerateMail && onSendMail && (
                <div className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-500/30 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-rose-700 dark:text-rose-300 min-w-0">
                    <Mail className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {activeConversation.mailLimitsLeft} Mail limits left · Convo ready for high-quality letter
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMailComposerOpen(true)}
                    className="min-h-[32px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Generate AI Mail (5P + 1V)</span>
                  </button>
                </div>
              )}

              {isMailSendingBlocked && (
                <div className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#2a2d32] border border-slate-300 dark:border-[#3e434b] text-[11px] text-slate-700 dark:text-slate-300 flex items-center gap-2">
                  <Mail className="w-3.5 h-3.5 shrink-0 text-rose-500" />
                  <span>Sending via Mail is temporarily disabled. Switch to Chat to send messages.</span>
                </div>
              )}

              {(() => {
                const draftPolicy = checkAntiMisleadPolicy(draft);
                return (
                  <>
                    {!draftPolicy.isClean && (
                      <div className="px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700/60 text-[11px] text-amber-800 dark:text-amber-200 flex items-center gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                        <span className="truncate">
                          Bawal mag-mislead (Meetup / Number Exchange): remove{' '}
                          <strong className="font-mono">{draftPolicy.matches.join(', ')}</strong> before sending.
                        </span>
                      </div>
                    )}
                    <div className="rounded-xl bg-slate-100 dark:bg-[#282b30] border border-slate-200 dark:border-[#3b4048] px-3 pt-2.5 pb-1.5">
                      <textarea
                        rows={2}
                        disabled={isMailSendingBlocked}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            if (draftPolicy.isClean && !isMailSendingBlocked) {
                              handleSend();
                            }
                          }
                        }}
                        placeholder={
                          isMailSendingBlocked
                            ? 'Mail sending is temporarily disabled'
                            : 'Type your message'
                        }
                        className="w-full min-h-[48px] max-h-28 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 resize-none focus:outline-none disabled:opacity-60"
                      />
                      <div className="flex items-center justify-end pt-1">
                        <span
                          className={`text-[11px] font-mono tabular-nums ${
                            draft.length > aiCharLimit
                              ? 'text-amber-600 dark:text-amber-400 font-semibold'
                              : 'text-slate-400'
                          }`}
                        >
                          {draft.length}/{aiCharLimit}
                        </span>
                      </div>
                    </div>
                  </>
                );
              })()}

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {onGenerateAiCopy && (
                    <button
                      type="button"
                      disabled={quickAiLoading}
                      onClick={handleQuickConvoReply}
                      className="min-h-[44px] lg:min-h-[36px] px-3 rounded-lg bg-slate-100 dark:bg-[#2b2e33] hover:bg-slate-200 dark:hover:bg-[#34383e] border border-slate-200 dark:border-[#3c4149] disabled:opacity-60 text-slate-800 dark:text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Sparkles
                        className={`w-3.5 h-3.5 text-[#646bd9] dark:text-[#8d94f5] ${
                          quickAiLoading ? 'animate-spin' : ''
                        }`}
                      />
                      <span>{quickAiLoading ? 'Replying...' : 'AI Reply'}</span>
                    </button>
                  )}

                  {onGenerateAiCopy && (
                    <button
                      type="button"
                      onClick={() => setUseAsianAbbr((v) => !v)}
                      className={`min-h-[44px] lg:min-h-[36px] px-2.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                        useAsianAbbr
                          ? 'bg-[#646bd9]/15 border-[#646bd9]/40 text-[#646bd9] dark:text-[#969cf7]'
                          : 'bg-slate-100 dark:bg-[#2b2e33] border-slate-200 dark:border-[#3c4149] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Asian Abbr: {useAsianAbbr ? 'ON' : 'OFF'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setActiveSheet('templates')}
                    aria-label="Quick replies"
                    title="Quick Replies"
                    className="min-h-[44px] min-w-[44px] lg:min-h-[36px] lg:min-w-[36px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-[#2b2e33] border border-slate-200 dark:border-[#3c4149] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#34383e] shrink-0"
                  >
                    <MessageSquareText className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveSheet('media')}
                    aria-label="Attach vault media"
                    title="Vault Media"
                    className="min-h-[44px] min-w-[44px] lg:min-h-[36px] lg:min-w-[36px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-[#2b2e33] border border-slate-200 dark:border-[#3c4149] text-amber-500 hover:bg-slate-200 dark:hover:bg-[#34383e] shrink-0"
                  >
                    <ImageIcon className="w-4 h-4" />
                  </button>

                  {onGenerateAiCopy && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setAiPreset('icebreaker');
                          setActiveSheet('ai');
                        }}
                        className="min-h-[44px] lg:min-h-[36px] px-2.5 rounded-lg bg-slate-100 dark:bg-[#2b2e33] hover:bg-slate-200 dark:hover:bg-[#34383e] border border-slate-200 dark:border-[#3c4149] text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
                      >
                        Icebreaker
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAiPreset('provo_nudge');
                          setAiSubCategory('teasing');
                          setActiveSheet('ai');
                        }}
                        className={`min-h-[44px] lg:min-h-[36px] px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                          isActiveNewLimit
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-100 dark:bg-[#2b2e33] hover:bg-slate-200 dark:hover:bg-[#34383e] border-slate-200 dark:border-[#3c4149] text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        Provo Options
                      </button>
                      {onGenerateMail && onSendMail && (
                        <button
                          type="button"
                          onClick={() => setMailComposerOpen(true)}
                          className="min-h-[44px] lg:min-h-[36px] px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors bg-slate-100 dark:bg-[#2b2e33] hover:bg-slate-200 dark:hover:bg-[#34383e] border-slate-200 dark:border-[#3c4149] text-slate-500 dark:text-slate-400"
                          title={
                            MAIL_SENDING_ENABLED
                              ? 'Open AI Mail Writer'
                              : 'AI Mail Writer (Sending disabled — draft & copy only)'
                          }
                        >
                          <Mail className="w-3.5 h-3.5" />
                          <span>{MAIL_SENDING_ENABLED ? 'AI Mail' : 'AI Mail (Draft)'}</span>
                        </button>
                      )}
                    </>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={
                    isMailSendingBlocked ||
                    (!draft.trim() && !attachedAsset) ||
                    !checkAntiMisleadPolicy(draft).isClean
                  }
                  className="min-h-[44px] lg:min-h-[38px] px-4 rounded-lg bg-[#646bd9] hover:bg-[#575ec7] text-white disabled:bg-slate-200 dark:disabled:bg-[#2b2e33] disabled:text-slate-400 dark:disabled:text-slate-500 disabled:pointer-events-none inline-flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors shrink-0"
                >
                  <span>{isMailSendingBlocked ? 'Mail Off' : 'Send'}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>
          </>
        )}
      </section>

      {/* RIGHT COLUMN (DESKTOP) / MAIN MOBILE LIST: DIALOGS */}
      <section
        className={`${
          selectedConversationId ? 'hidden lg:flex' : 'flex'
        } flex-col min-h-0 h-full border-l border-slate-200 dark:border-[#2e3238] bg-white dark:bg-[#1e2024]`}
      >
        {/* Dialogs Header + Compact View Switch */}
        <div className="px-3.5 pt-3 pb-2.5 border-b border-slate-200 dark:border-[#2e3238] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Dialogs</h2>
            <button
              type="button"
              role="switch"
              aria-checked={compactView}
              onClick={() => setCompactView((v) => !v)}
              className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 min-h-[32px]"
            >
              <span
                className={`w-8 h-4.5 rounded-full p-0.5 transition-colors flex items-center ${
                  compactView ? 'bg-[#646bd9] justify-end' : 'bg-slate-300 dark:bg-[#363a40] justify-start'
                }`}
              >
                <span className="w-3.5 h-3.5 rounded-full bg-white" />
              </span>
              <span>Compact view</span>
            </button>
          </div>

          {/* 3 Filter Dropdowns Row */}
          <div className="grid grid-cols-3 gap-1.5">
            <select
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value as 'all' | 'chat' | 'mail')}
              aria-label="Filter by channel"
              className="min-h-[36px] px-2 rounded-lg bg-slate-100 dark:bg-[#2a2d32] border border-slate-200 dark:border-[#373b42] text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
            >
              <option value="all">All</option>
              <option value="chat">Chat</option>
              <option value="mail">Mail</option>
            </select>

            <select
              value={selectedProfileId}
              onChange={(e) => setSelectedProfileId(e.target.value)}
              aria-label="Filter by profile"
              className="min-h-[36px] px-2 rounded-lg bg-slate-100 dark:bg-[#2a2d32] border border-slate-200 dark:border-[#373b42] text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-[#646bd9] truncate"
            >
              <option value="all">All Profiles</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name.split(' ')[0]}
                </option>
              ))}
            </select>

            <select
              value={filter}
              onChange={(e) => {
                const next = e.target.value as ChatFilter;
                setFilter(next);
                onFilterChange?.(next);
              }}
              aria-label="Filter by status"
              className="min-h-[36px] px-2 rounded-lg bg-slate-100 dark:bg-[#2a2d32] border border-slate-200 dark:border-[#373b42] text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
            >
              <option value="active">Active</option>
              <option value="vip">VIP</option>
              <option value="premium">Premium</option>
              <option value="saved">Saved</option>
              <option value="unanswered">Unanswered</option>
              <option value="new_limits">New limits</option>
              <option value="gift_eligible">Gift eligible</option>
              <option value="tu_history">TU History</option>
              <option value="ru_24">RU 24</option>
              <option value="manually_sent">Manually sent</option>
              <option value="all">All</option>
              <option value="blocked">Blocked</option>
            </select>
          </div>

          {/* Online Toggle + Search Input */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={onlineOnly}
              onClick={() => setOnlineOnly((v) => !v)}
              className="inline-flex items-center gap-1.5 min-h-[36px] shrink-0 text-xs text-slate-600 dark:text-slate-300"
            >
              <span
                className={`w-8 h-4.5 rounded-full p-0.5 transition-colors flex items-center ${
                  onlineOnly ? 'bg-emerald-500 justify-end' : 'bg-slate-300 dark:bg-[#363a40] justify-start'
                }`}
              >
                <span className="w-3.5 h-3.5 rounded-full bg-white" />
              </span>
              <span>Online</span>
            </button>

            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by name or ID"
                className="w-full min-h-[36px] pl-8 pr-2.5 rounded-lg bg-slate-100 dark:bg-[#2a2d32] border border-slate-200 dark:border-[#373b42] text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
              />
            </div>
          </div>
        </div>

        {/* Dialogs List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-[#282c32] pb-20 lg:pb-4">
          {filteredConversations.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {filterLoading
                  ? 'Syncing dialogs from helper-app.com...'
                  : 'No dialogs match these filters'}
              </p>
              {!filterLoading && (
                <button
                  type="button"
                  onClick={() => {
                    setFilter('active');
                    setChannelFilter('all');
                    setSelectedProfileId('all');
                    setOnlineOnly(false);
                    setSearchQuery('');
                  }}
                  className="mt-3 min-h-[38px] px-4 rounded-lg bg-slate-100 dark:bg-[#2a2d32] text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Reset filters
                </button>
              )}
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const lastMsg = conv.messages[conv.messages.length - 1];
              const isSelected = conv.id === selectedConversationId;
              const creatorAvatar = getProfileAvatar(conv.profileId);

              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => onSelectConversation(conv.id)}
                  className={`w-full text-left px-3.5 ${
                    compactView ? 'py-2.5' : 'py-3'
                  } flex items-start gap-2.5 transition-colors ${
                    isSelected
                      ? 'bg-[#646bd9]/12 dark:bg-[#2d3138]'
                      : 'hover:bg-slate-50 dark:hover:bg-[#24272c]'
                  }`}
                >
                  {/* Dual Paired Avatars (Creator + Client) */}
                  <div className="flex items-center shrink-0 pt-0.5">
                    {creatorAvatar && (
                      <div className="w-8 h-8 rounded-full overflow-hidden border border-slate-200 dark:border-[#363a40] -mr-2.5 z-0">
                        <SafeImage src={creatorAvatar} alt={getProfileName(conv.profileId)} />
                      </div>
                    )}
                    <div className="relative w-9 h-9 rounded-full overflow-hidden border-2 border-white dark:border-[#1e2024] z-10">
                      <SafeImage
                        src={conv.clientAvatar || creatorAvatar}
                        alt={conv.clientName}
                        fallbackText={conv.clientName}
                      />
                      {conv.isOnline && (
                        <span
                          aria-label="Online"
                          className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#1e2024]"
                        />
                      )}
                    </div>
                  </div>

                  {/* Dialog Metadata & Preview */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {conv.clientName}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {conv.channel === 'mail' ? (
                          <Mail className="w-3.5 h-3.5 text-rose-400" />
                        ) : (
                          <MessageSquare className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
                        )}
                      </div>
                    </div>

                    <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="truncate">
                        {getProfileName(conv.profileId).split(' ')[0]}
                        {conv.isNewLimit || conv.incomingLabel === 'New limits' ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                            {' '}
                            · New limits
                          </span>
                        ) : conv.isIncomingTask ? (
                          ` · ${conv.incomingLabel || 'Incoming'}`
                        ) : (
                          ''
                        )}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums shrink-0">
                        {conv.isIncomingTask && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-semibold">
                            <Clock className="w-2.5 h-2.5" />
                            <span>{formatLiveTaskTimer(conv)}</span>
                          </span>
                        )}
                        {conv.isBookmarked && (
                          <Star className="w-3 h-3 text-amber-500" fill="currentColor" />
                        )}
                        <CheckCheck className="w-3 h-3 text-slate-400" />
                        <span>
                          {conv.isIncomingTask ? formatTaskArrivalTime(conv) : conv.lastMessageTime}
                        </span>
                      </span>
                    </div>

                    {!compactView && (
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <p
                          className={`text-xs truncate ${
                            conv.unreadCount > 0
                              ? 'font-medium text-slate-900 dark:text-slate-100'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {lastMsg?.sender === 'operator' ? 'You: ' : ''}
                          {lastMsg?.text || lastMsg?.media?.title}
                        </p>
                        {conv.unreadCount > 0 && (
                          <span className="min-w-[18px] h-[18px] px-1 rounded bg-[#646bd9] text-white text-[10px] font-mono font-semibold tabular-nums inline-flex items-center justify-center shrink-0">
                            {conv.unreadCount}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </button>
              );
            })
          )}

          {hasMoreConversations && onLoadMoreConversations && (
            <div className="p-3">
              <button
                type="button"
                disabled={loadingMore}
                onClick={onLoadMoreConversations}
                className="w-full min-h-[40px] rounded-lg bg-slate-100 dark:bg-[#2a2d32] hover:bg-slate-200 dark:hover:bg-[#33373d] text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-50"
              >
                {loadingMore ? 'Loading older dialogs...' : 'Load older dialogs'}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* MODALS / BOTTOM SHEETS (Profile Info, AI Writer, Quick Replies, Media Vault, Notes) */}
      {activeSheet !== 'none' && activeConversation && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setActiveSheet('none')}
        >
          <div
            className={`w-full ${
              activeSheet === 'profile' ? 'max-w-3xl' : 'max-w-lg'
            } rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#24272b] border-t sm:border border-slate-200 dark:border-[#363a40] p-5 pb-safe max-h-[88dvh] flex flex-col`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-600 rounded-full mx-auto mb-4 shrink-0 sm:hidden" />

            <div className="flex items-center justify-between mb-4 shrink-0 gap-2">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {activeSheet === 'templates'
                  ? 'Quick Replies'
                  : activeSheet === 'media'
                  ? 'Attach from Vault'
                  : activeSheet === 'profile'
                  ? profileTab === 'creator'
                    ? 'Assigned Profile (TU)'
                    : 'RU information'
                  : activeSheet === 'ai'
                  ? 'AI Message & Mail Writer'
                  : 'Client Notes'}
              </h3>
              <div className="flex items-center gap-1.5">
                {activeSheet === 'profile' && onRefreshProfile && profileTab === 'client' && (
                  <button
                    type="button"
                    onClick={() => onRefreshProfile(activeConversation.id)}
                    disabled={profileLoading}
                    aria-label="Sync profile info"
                    title="Refresh RU information"
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#31353b] disabled:opacity-50"
                  >
                    <RefreshCw className={`w-4 h-4 ${profileLoading ? 'animate-spin' : ''}`} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveSheet('none')}
                  aria-label="Close sheet"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-[#31353b]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto flex-1 space-y-3">
              {activeSheet === 'profile' && (
                <div className="space-y-4 text-sm">
                  {profileTab === 'creator' ? (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        {onSyncTuProfiles ? (
                          <button
                            type="button"
                            onClick={() => void onSyncTuProfiles()}
                            disabled={tuSyncLoading}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${tuSyncLoading ? 'animate-spin' : ''}`}
                            />
                            <span>
                              {tuSyncLoading ? 'Fetching TU profiles...' : 'Sync TU from Site'}
                            </span>
                          </button>
                        ) : (
                          <span />
                        )}
                        <button
                          type="button"
                          onClick={() => setProfileTab('client')}
                          className="text-xs font-medium text-[#646bd9] dark:text-[#8d94f5] hover:underline"
                        >
                          Switch to RU information
                        </button>
                      </div>
                      <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] flex items-center gap-3.5">
                        <div className="w-16 h-16 rounded-xl overflow-hidden border border-slate-200 dark:border-[#3a3e45] shrink-0 bg-slate-200 dark:bg-[#2b2e33]">
                          <SafeImage
                            src={activeProfile?.avatar}
                            alt={activeProfile?.name || 'Assigned Profile'}
                            fallbackText={activeProfile?.name || 'TU'}
                          />
                        </div>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="font-semibold text-base text-slate-900 dark:text-white truncate">
                              {activeProfile?.name || 'Assigned Profile'}
                              {activeProfile?.age ? `, ${activeProfile.age}` : ''}
                            </h4>
                            {activeProfile?.siteSynced && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-semibold">
                                Site Synced{activeProfile.lastSyncedAt ? ` · ${activeProfile.lastSyncedAt}` : ''}
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            ID {activeProfile?.id || activeConversation.tuId || activeConversation.profileId}
                            {activeProfile?.handle ? ` · ${activeProfile.handle}` : ''}
                          </p>
                          {(activeProfile?.occupation || activeProfile?.hobbies?.length || activeProfile?.languages?.length) && (
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                              {[
                                activeProfile?.occupation,
                                activeProfile?.hobbies?.slice(0, 3).join(', '),
                                activeProfile?.languages?.join('/'),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          )}
                          <div className="flex items-center gap-3 pt-1 text-xs text-slate-600 dark:text-slate-300">
                            <span>
                              Active chats:{' '}
                              <strong className="font-mono tabular-nums">
                                {activeProfile?.activeChats ?? 0}
                              </strong>
                            </span>
                            <span>
                              Unread:{' '}
                              <strong className="font-mono tabular-nums">
                                {activeProfile?.unreadCount ?? 0}
                              </strong>
                            </span>
                          </div>
                        </div>
                      </div>

                      {activeProfile && onUpdateProfilePersona && (
                        <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                              Persona Profile Context (Used in Provocations &amp; All AI Replies)
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              Auto-synced with AI
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div>
                              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                Persona Gender
                              </label>
                              <input
                                type="text"
                                value={activeProfile.gender ?? ''}
                                onChange={(e) =>
                                  onUpdateProfilePersona(activeProfile.id, {gender: e.target.value})
                                }
                                placeholder="e.g. Female, Male, Non-binary"
                                className="w-full min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-[#2a2d32] border border-slate-200 dark:border-[#3a3e45] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                Preferred Language
                              </label>
                              <input
                                type="text"
                                value={activeProfile.preferredLanguage ?? ''}
                                onChange={(e) =>
                                  onUpdateProfilePersona(activeProfile.id, {
                                    preferredLanguage: e.target.value,
                                  })
                                }
                                placeholder="auto (match sender) or English, Spanish"
                                className="w-full min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-[#2a2d32] border border-slate-200 dark:border-[#3a3e45] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                Personality
                              </label>
                              <input
                                type="text"
                                value={activeProfile.personality ?? ''}
                                onChange={(e) =>
                                  onUpdateProfilePersona(activeProfile.id, {
                                    personality: e.target.value,
                                  })
                                }
                                placeholder="e.g. warm, witty, romantic"
                                className="w-full min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-[#2a2d32] border border-slate-200 dark:border-[#3a3e45] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                Communication Style
                              </label>
                              <input
                                type="text"
                                value={activeProfile.communicationStyle ?? ''}
                                onChange={(e) =>
                                  onUpdateProfilePersona(activeProfile.id, {
                                    communicationStyle: e.target.value,
                                  })
                                }
                                placeholder="e.g. concise, teasing, professional"
                                className="w-full min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-[#2a2d32] border border-slate-200 dark:border-[#3a3e45] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                Persona City
                              </label>
                              <input
                                type="text"
                                value={activeProfile.city ?? ''}
                                onChange={(e) =>
                                  onUpdateProfilePersona(activeProfile.id, {city: e.target.value})
                                }
                                placeholder="e.g. Prague, Kyiv, Manila"
                                className="w-full min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-[#2a2d32] border border-slate-200 dark:border-[#3a3e45] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                Persona Country
                              </label>
                              <input
                                type="text"
                                value={activeProfile.country ?? ''}
                                onChange={(e) =>
                                  onUpdateProfilePersona(activeProfile.id, {country: e.target.value})
                                }
                                placeholder="e.g. Czech Republic, France"
                                className="w-full min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-[#2a2d32] border border-slate-200 dark:border-[#3a3e45] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                              Persona Work / Bio
                            </label>
                            <input
                              type="text"
                              value={activeProfile.about ?? ''}
                              onChange={(e) =>
                                onUpdateProfilePersona(activeProfile.id, {about: e.target.value})
                              }
                              placeholder="Short background note so AI stays consistent"
                              className="w-full min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-[#2a2d32] border border-slate-200 dark:border-[#3a3e45] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    (() => {
                      const d = activeConversation.profileDetails;
                      const displayName = d?.name || activeConversation.clientName;
                      const displayId = activeConversation.ruId || activeConversation.clientHandle;
                      const displayAvatar =
                        d?.avatarUrl ||
                        activeConversation.clientAvatar ||
                        getProfileAvatar(activeConversation.profileId);
                      const galleryPhotos = d?.galleryUrls?.length
                        ? d.galleryUrls
                        : displayAvatar
                        ? [displayAvatar]
                        : [];
                      const storyText = d?.about || '';
                      const isLongStory = storyText.length > 150;
                      const visibleStory =
                        isLongStory && !storyExpanded
                          ? `${storyText.slice(0, 150).trim()}...`
                          : storyText;

                      return (
                        <div className="grid grid-cols-1 md:grid-cols-[215px_1fr] gap-4 items-start">
                          {/* LEFT PROFILE CARD (matches RU information sidebar) */}
                          <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#2a2d32] border border-slate-200 dark:border-[#363a40] space-y-3.5">
                            <div className="relative w-full max-w-[180px] mx-auto aspect-square rounded-xl overflow-hidden bg-slate-200 dark:bg-[#e8eaed] border border-slate-200 dark:border-[#3c4047]">
                              <SafeImage
                                src={displayAvatar}
                                alt={displayName}
                                fallbackText={displayName}
                              />
                              {activeConversation.isOnline && (
                                <span
                                  aria-label="Online"
                                  className="absolute bottom-2 right-2 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#2a2d32]"
                                />
                              )}
                            </div>

                            <div className="text-center space-y-1.5">
                              <h4 className="font-semibold text-base text-slate-900 dark:text-white truncate">
                                {displayName}
                                {d?.age ? `, ${d.age}` : ''}
                              </h4>
                              <span className="inline-block px-2.5 py-1 rounded-md bg-slate-200 dark:bg-[#34383f] text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200">
                                ID {displayId}
                              </span>
                            </div>

                            <div className="border-t border-slate-200 dark:border-[#373b42] pt-3 space-y-2.5 text-xs">
                              <div className="flex items-start gap-2.5">
                                <Globe className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                                <div className="min-w-0">
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Country</p>
                                  <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                    {d?.country || 'Not specified'}
                                  </p>
                                </div>
                              </div>

                              <div className="flex items-start gap-2.5">
                                <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                                <div className="min-w-0">
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400">City</p>
                                  <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                    {d?.city || 'Not specified'}
                                  </p>
                                </div>
                              </div>

                              <div className="flex items-start gap-2.5">
                                <Link2 className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                                <div className="min-w-0 space-y-0.5">
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Platform</p>
                                  <span className="inline-block px-2 py-0.5 rounded bg-slate-200 dark:bg-[#353940] text-[11px] font-medium text-slate-800 dark:text-slate-100">
                                    {d?.platform || 'TalkyTimes'}
                                  </span>
                                </div>
                              </div>

                              <div className="flex items-start gap-2.5">
                                <Heart className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                                <div className="min-w-0 space-y-0.5">
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Mood</p>
                                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-200 dark:bg-[#1e2024] border border-slate-300 dark:border-[#3a3e45] text-[11px] font-medium text-slate-800 dark:text-slate-100">
                                    <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                                    {d?.mood || (activeConversation.isOnline ? 'Active now' : 'Offline')}
                                  </span>
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* RIGHT DETAIL PANEL */}
                          <div className="space-y-3 min-w-0">
                            {/* Top Segmented Tabs: Basic information | Gallery */}
                            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e]">
                              <button
                                type="button"
                                onClick={() => setRuModalTab('basic')}
                                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                                  ruModalTab === 'basic'
                                    ? 'bg-[#2c4e55] text-[#8ee3ec] border border-[#3c6973]'
                                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                                }`}
                              >
                                <User className="w-3.5 h-3.5" />
                                <span>Basic information</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setRuModalTab('gallery')}
                                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                                  ruModalTab === 'gallery'
                                    ? 'bg-[#2c4e55] text-[#8ee3ec] border border-[#3c6973]'
                                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                                }`}
                              >
                                <ImageIcon className="w-3.5 h-3.5" />
                                <span>Gallery{galleryPhotos.length > 0 ? ` (${galleryPhotos.length})` : ''}</span>
                              </button>
                            </div>

                            {profileLoading && !d && (
                              <p className="text-xs text-slate-500 dark:text-slate-400 px-1">
                                Loading RU information from helper-app.com...
                              </p>
                            )}

                            {ruModalTab === 'gallery' ? (
                              galleryPhotos.length === 0 ? (
                                <div className="p-8 rounded-xl bg-slate-50 dark:bg-[#2a2d32] border border-slate-200 dark:border-[#363a40] text-center text-xs text-slate-500 dark:text-slate-400">
                                  No photos listed on this client&apos;s gallery yet.
                                </div>
                              ) : (
                                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                                  {galleryPhotos.map((url, idx) => (
                                    <div
                                      key={`${url}-${idx}`}
                                      className="aspect-square rounded-xl overflow-hidden bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40]"
                                    >
                                      <SafeImage src={url} alt={`${displayName} photo ${idx + 1}`} />
                                    </div>
                                  ))}
                                </div>
                              )
                            ) : (
                              <>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                  {/* Basic info card */}
                                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#2a2d32] border border-slate-200 dark:border-[#363a40] space-y-2.5">
                                    <h5 className="text-xs font-semibold text-teal-600 dark:text-[#6dc5cf] inline-flex items-center gap-1.5">
                                      <FileText className="w-3.5 h-3.5" />
                                      <span>Basic info</span>
                                    </h5>
                                    <div className="space-y-2 text-xs">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-slate-500 dark:text-slate-400">Name</span>
                                        <span className="font-medium text-slate-900 dark:text-slate-100 text-right truncate">
                                          {displayName}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-slate-500 dark:text-slate-400">Date of birth</span>
                                        <span className="font-medium font-mono tabular-nums text-slate-900 dark:text-slate-100">
                                          {d?.birthDate || '—'}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-slate-500 dark:text-slate-400">Marital status</span>
                                        <span className="font-medium text-slate-900 dark:text-slate-100">
                                          {d?.maritalStatus || activeConversation.clientTier}
                                        </span>
                                      </div>
                                    </div>
                                  </div>

                                  {/* About / Interests card */}
                                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#2a2d32] border border-slate-200 dark:border-[#363a40] space-y-2.5">
                                    <h5 className="text-xs font-semibold text-teal-600 dark:text-[#6dc5cf] inline-flex items-center gap-1.5">
                                      <User className="w-3.5 h-3.5" />
                                      <span>About</span>
                                    </h5>
                                    {d?.hobbies?.length ? (
                                      <div className="flex items-start justify-between gap-2 text-xs">
                                        <span className="text-slate-500 dark:text-slate-400 shrink-0 pt-1">
                                          Interests
                                        </span>
                                        <div className="flex flex-wrap justify-end gap-1.5">
                                          {d.hobbies.map((hobby) => (
                                            <span
                                              key={hobby}
                                              className="px-2 py-0.5 rounded bg-white dark:bg-[#1e2024] border border-slate-200 dark:border-[#3a3e45] text-[11px] font-medium text-slate-800 dark:text-slate-100"
                                            >
                                              {hobby}
                                            </span>
                                          ))}
                                        </div>
                                      </div>
                                    ) : (
                                      <p className="text-xs text-slate-500 dark:text-slate-400">
                                        No interests listed
                                      </p>
                                    )}
                                    {(d?.movieGenres?.length || d?.musicGenres?.length) && (
                                      <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                                        {[...(d.movieGenres ?? []), ...(d.musicGenres ?? [])].join(' · ')}
                                      </p>
                                    )}
                                  </div>

                                  {/* Looking for card */}
                                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#2a2d32] border border-slate-200 dark:border-[#363a40] space-y-2.5">
                                    <h5 className="text-xs font-semibold text-teal-600 dark:text-[#6dc5cf] inline-flex items-center gap-1.5">
                                      <Heart className="w-3.5 h-3.5" />
                                      <span>Looking for</span>
                                    </h5>
                                    <div className="space-y-2 text-xs">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-slate-500 dark:text-slate-400">People aged</span>
                                        <span className="font-medium font-mono tabular-nums text-slate-900 dark:text-slate-100">
                                          {d?.lookingForAge || '—'}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-slate-500 dark:text-slate-400">Gender</span>
                                        <span className="font-medium text-slate-900 dark:text-slate-100">
                                          {d?.lookingForGender || '—'}
                                        </span>
                                      </div>
                                      {d?.goals?.length ? (
                                        <div className="flex items-start justify-between gap-2">
                                          <span className="text-slate-500 dark:text-slate-400 shrink-0">Goals</span>
                                          <span className="font-medium text-slate-900 dark:text-slate-100 text-right">
                                            {d.goals.join(', ')}
                                          </span>
                                        </div>
                                      ) : null}
                                    </div>
                                  </div>

                                  {/* Story card */}
                                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#2a2d32] border border-slate-200 dark:border-[#363a40] space-y-2">
                                    <h5 className="text-xs font-semibold text-teal-600 dark:text-[#6dc5cf] inline-flex items-center gap-1.5">
                                      <FileText className="w-3.5 h-3.5" />
                                      <span>Story</span>
                                    </h5>
                                    {storyText ? (
                                      <div className="space-y-1.5">
                                        <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                                          {visibleStory}
                                        </p>
                                        {isLongStory && (
                                          <button
                                            type="button"
                                            onClick={() => setStoryExpanded((v) => !v)}
                                            className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 dark:text-[#6dc5cf] hover:underline"
                                          >
                                            <span>{storyExpanded ? 'Show less' : 'Show more'}</span>
                                            {storyExpanded ? (
                                              <ChevronUp className="w-3.5 h-3.5" />
                                            ) : (
                                              <ChevronDown className="w-3.5 h-3.5" />
                                            )}
                                          </button>
                                        )}
                                      </div>
                                    ) : (
                                      <p className="text-xs text-slate-500 dark:text-slate-400">
                                        No story added yet.
                                      </p>
                                    )}
                                  </div>
                                </div>

                                {/* Limits & Quick AI Actions */}
                                <div className="grid grid-cols-3 gap-2 text-xs">
                                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#2a2d32] border border-slate-200 dark:border-[#363a40]">
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Chat Left</p>
                                    <p className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                                      {activeConversation.chatLimitsLeft ?? 0}/10
                                    </p>
                                  </div>
                                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#2a2d32] border border-slate-200 dark:border-[#363a40]">
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Mails Left</p>
                                    <p className="font-mono tabular-nums font-semibold text-rose-500 dark:text-rose-400">
                                      {activeConversation.mailLimitsLeft ?? 0}/2
                                    </p>
                                  </div>
                                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#2a2d32] border border-slate-200 dark:border-[#363a40]">
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Total Spent</p>
                                    <p className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                                      ${activeConversation.totalSpent}
                                    </p>
                                  </div>
                                </div>

                                {activeConversation.note && (
                                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1">
                                    <h4 className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                                      Operator Note
                                    </h4>
                                    <p className="text-xs text-slate-800 dark:text-slate-100">
                                      {activeConversation.note}
                                    </p>
                                  </div>
                                )}

                                {onGenerateAiCopy && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setAiPreset('profile_opener');
                                        setAiCharLimit(180);
                                        setActiveSheet('ai');
                                      }}
                                      className="w-full min-h-[42px] rounded-xl bg-[#646bd9] hover:bg-[#575ec7] text-white text-xs font-semibold inline-flex items-center justify-center gap-2"
                                    >
                                      <Sparkles className="w-4 h-4" />
                                      <span>Profile Opener (180)</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setAiPreset('provo_nudge');
                                        setAiSubCategory('teasing');
                                        setActiveSheet('ai');
                                      }}
                                      className="w-full min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-2"
                                    >
                                      <Flame className="w-4 h-4" />
                                      <span>Provo from Profile</span>
                                    </button>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })()
                  )}
                </div>
              )}

              {activeSheet === 'ai' && (
                <div className="space-y-4 text-sm">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {(
                      [
                        {key: 'convo_reply', label: 'Convo Reply (1)'},
                        {key: 'short_reply', label: 'Short Replies (3)'},
                        {key: 'chat_request', label: 'Chat Request (<220)'},
                        {key: 'profile_opener', label: 'Profile Opener (5)'},
                        {key: 'provo_nudge', label: 'Provo (No Reply)'},
                        {key: 'mood_provo', label: 'Mood Provo (15/Cat)'},
                        {key: 'wink_like', label: 'Winks & Likes (10)'},
                        {key: 'gift_pitch', label: 'Gift Parinig (3)'},
                        {key: 'follow_up', label: 'Follow-Up (<125)'},
                        {key: 'icebreaker', label: 'Icebreaker (5)'},
                        {key: 'mail', label: 'Mail + Notice'},
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          setAiPreset(item.key);
                          if (item.key === 'wink_like') {
                            setAiSubCategory('wink');
                            setAiCharLimit(115);
                          } else if (item.key === 'provo_nudge') {
                            setAiSubCategory('teasing');
                            setAiCharLimit(124);
                          } else if (item.key === 'mood_provo') {
                            setAiSubCategory('hot_seductive');
                            setAiCharLimit(160);
                          } else if (item.key === 'gift_pitch') {
                            setAiCharLimit(124);
                          } else if (item.key === 'chat_request') {
                            setAiCharLimit(219);
                          } else if (item.key === 'profile_opener') {
                            setAiCharLimit(180);
                          } else if (item.key === 'follow_up') {
                            setAiCharLimit(124);
                          } else if (item.key === 'short_reply') {
                            setAiCharLimit(80);
                          } else if (item.key === 'convo_reply' || item.key === 'icebreaker') {
                            setAiCharLimit(124);
                          }
                        }}
                        className={`min-h-[38px] px-2.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors ${
                          item.key === 'convo_reply' ? 'col-span-2 sm:col-span-3' : ''
                        } ${
                          aiPreset === item.key
                            ? 'bg-[#646bd9] text-white'
                            : 'bg-slate-100 dark:bg-[#2d3138] text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>

                  {aiPreset === 'provo_nudge' && (
                    <div className="space-y-3 p-3 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e]">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            Profile Mode (Basa sa Profile)
                          </span>
                          {isActiveNewLimit && (
                            <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                              New limits active
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                          {(
                            [
                              {key: 'auto', label: 'Auto'},
                              {key: 'romantic', label: 'Romantic'},
                              {key: 'playful', label: 'Playful'},
                              {key: 'bold', label: 'Bold'},
                              {key: 'curious', label: 'Curious'},
                            ] as const
                          ).map((modeOpt) => (
                            <button
                              key={modeOpt.key}
                              type="button"
                              onClick={() => setProfileMode(modeOpt.key)}
                              className={`min-h-[36px] px-2 rounded-lg text-xs font-medium whitespace-nowrap ${
                                profileMode === modeOpt.key
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-white dark:bg-[#2a2d32] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#3a3e45]'
                              }`}
                            >
                              {modeOpt.label}
                            </button>
                          ))}
                        </div>
                        {activeConversation.profileDetails && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            Reading:{' '}
                            {[
                              activeConversation.profileDetails.age
                                ? `${activeConversation.profileDetails.age}y`
                                : null,
                              activeConversation.profileDetails.city,
                              activeConversation.profileDetails.hobbies?.slice(0, 3).join(', '),
                            ]
                              .filter(Boolean)
                              .join(' · ') || activeConversation.clientName}
                          </p>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <span className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          Client Status
                        </span>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(
                            [
                              {
                                key: 'auto',
                                label: `Auto (${activeConversation.isOnline ? 'Online' : 'Offline'})`,
                              },
                              {key: 'online', label: 'Online'},
                              {key: 'offline', label: 'Offline'},
                            ] as const
                          ).map((st) => (
                            <button
                              key={st.key}
                              type="button"
                              onClick={() => setAiClientStatus(st.key)}
                              className={`min-h-[36px] px-2 rounded-lg text-xs font-medium whitespace-nowrap ${
                                aiClientStatus === st.key
                                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                                  : 'bg-white dark:bg-[#2a2d32] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#3a3e45]'
                              }`}
                            >
                              {st.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <span className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          Provocative Vibe
                        </span>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(
                            [
                              {key: 'teasing', label: 'Teasing'},
                              {key: 'bold_flirt', label: 'Bold Flirt'},
                              {key: 'playful_dare', label: 'Playful Dare'},
                            ] as const
                          ).map((vibe) => (
                            <button
                              key={vibe.key}
                              type="button"
                              onClick={() => setAiSubCategory(vibe.key)}
                              className={`min-h-[36px] px-2 rounded-lg text-xs font-medium whitespace-nowrap ${
                                aiSubCategory === vibe.key
                                  ? 'bg-[#646bd9] text-white'
                                  : 'bg-white dark:bg-[#2a2d32] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#3a3e45]'
                              }`}
                            >
                              {vibe.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {aiPreset !== 'mail' && aiPreset !== 'mood_provo' && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                          Char Limit (Master Prompt Budget)
                        </span>
                        <input
                          type="number"
                          min={20}
                          max={500}
                          value={aiCharLimit}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (!Number.isNaN(val)) setAiCharLimit(val);
                          }}
                          aria-label="Custom character limit"
                          className="w-20 min-h-[34px] px-2.5 rounded-lg bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-xs font-mono tabular-nums text-right text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
                        />
                      </div>
                      <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                        {[25, 80, 115, 124, 160, 220, 300].map((limitOpt) => (
                          <button
                            key={limitOpt}
                            type="button"
                            onClick={() => setAiCharLimit(limitOpt)}
                            className={`min-h-[34px] rounded-lg text-xs font-mono tabular-nums font-medium ${
                              aiCharLimit === limitOpt
                                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                                : 'bg-slate-100 dark:bg-[#2d3138] text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {limitOpt}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-2">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={useAsianAbbr}
                      onClick={() => setUseAsianAbbr((v) => !v)}
                      className={`w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors ${
                        useAsianAbbr
                          ? 'bg-[#646bd9]/12 border-[#646bd9]/40'
                          : 'bg-slate-50 dark:bg-[#1e2024] border-slate-200 dark:border-[#34383e]'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          Asian Abbreviations
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          Casual short text (u, r, ur, rn, tbh, ngl, hehe, wbu)
                        </p>
                      </div>
                      <span
                        className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                          useAsianAbbr ? 'bg-[#646bd9] justify-end' : 'bg-slate-300 dark:bg-[#363a40] justify-start'
                        }`}
                      >
                        <span className="w-5 h-5 rounded-full bg-white shadow-sm" />
                      </span>
                    </button>

                    {aiPreset !== 'mail' && (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={humanStyle}
                        onClick={() => setHumanStyle((v) => !v)}
                        className={`w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors ${
                          humanStyle
                            ? 'bg-emerald-500/12 border-emerald-500/40'
                            : 'bg-slate-50 dark:bg-[#1e2024] border-slate-200 dark:border-[#34383e]'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white">
                            Human Style &amp; Light Typos
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            Natural unscripted phrasing with occasional realistic fast-typing quirks
                          </p>
                        </div>
                        <span
                          className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                            humanStyle ? 'bg-emerald-500 justify-end' : 'bg-slate-300 dark:bg-[#363a40] justify-start'
                          }`}
                        >
                          <span className="w-5 h-5 rounded-full bg-white shadow-sm" />
                        </span>
                      </button>
                    )}
                  </div>

                  {aiPreset === 'profile_opener' && (
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      Online / Profile Startup (180 chars): Starts with{' '}
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {activeConversation.clientName}
                      </span>{' '}
                      + &ldquo;I like your profile / your profile showed that / I am amazed with your profile&rdquo;. Sweet, flirty English, open-ended ?, no quotes, no hyphens, no emoji, no meetup/beside you.
                    </div>
                  )}

                  {aiPreset === 'chat_request' && (
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      Chat Request Opener (&lt;220 chars): Starts with{' '}
                      <span className="font-semibold text-slate-900 dark:text-white">
                        hey {(activeConversation.clientName.trim().split(/\s+/)[0] || 'name').toLowerCase()},
                      </span>{' '}
                      + profile tie-in (or curiosity hook if blank) + 2–3 ALL CAPS emphasis words + casual shorthand (u, ur, wat, rn) + 1 easy open-ended question. Zero emojis, zero hyphens.
                    </div>
                  )}

                  {aiPreset === 'mood_provo' && (
                    <div className="space-y-2 p-3 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          Mood Provo Category (15 each · 100–160 chars)
                        </span>
                        <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                          {activeConversation.clientName} first
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(
                          [
                            {key: 'hot_seductive', label: 'Hot & Seductive (15)'},
                            {key: 'friendship', label: 'Friendship (15)'},
                            {key: 'real_love', label: 'Real Love (15)'},
                            {key: 'all_categories', label: 'All 3 Categories (Full Page 15×3)'},
                          ] as const
                        ).map((cat) => (
                          <button
                            key={cat.key}
                            type="button"
                            onClick={() => setAiSubCategory(cat.key)}
                            className={`min-h-[38px] px-2.5 rounded-lg text-xs font-medium text-center ${
                              aiSubCategory === cat.key
                                ? 'bg-[#646bd9] text-white'
                                : 'bg-white dark:bg-[#2a2d32] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#3a3e45]'
                            }`}
                          >
                            {cat.label}
                          </button>
                        ))}
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        Seductive &amp; flirty · ends with 1 open-ended ? · no dash, no quotes, no emoji.
                      </p>
                    </div>
                  )}

                  {aiPreset === 'wink_like' && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            {key: 'wink', label: 'Sent Wink'},
                            {key: 'post_like', label: 'Liked Post'},
                            {key: 'photo_like', label: 'Liked Photo'},
                          ] as const
                        ).map((sub) => (
                          <button
                            key={sub.key}
                            type="button"
                            onClick={() => setAiSubCategory(sub.key)}
                            className={`min-h-[38px] px-2 rounded-lg text-xs font-medium whitespace-nowrap ${
                              aiSubCategory === sub.key
                                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                                : 'bg-slate-100 dark:bg-[#2d3138] text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {sub.label}
                          </button>
                        ))}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Short (≤115 chars) · fresh non-templated formats · daring &amp; flirty + open-ended ? · no quotes, no hyphens, no emoji, no dots.
                      </p>
                    </div>
                  )}

                  {aiPreset === 'gift_pitch' && (
                    <div className="space-y-2.5 p-3 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 inline-flex items-center gap-1.5">
                          <Gift className="w-3.5 h-3.5" />
                          <span>Target Virtual Gift (&ldquo;Parinig&rdquo; Style)</span>
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">100–149 chars · No emojis</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {['Teddy Bear', 'Roses', 'Coffee', 'Champagne', 'Diamond Ring'].map((giftName) => (
                          <button
                            key={giftName}
                            type="button"
                            onClick={() => setAiTargetGift(giftName)}
                            className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-medium border transition-colors ${
                              aiTargetGift.toLowerCase() === giftName.toLowerCase()
                                ? 'bg-rose-600 border-rose-600 text-white'
                                : 'bg-white dark:bg-[#2a2d32] border-slate-200 dark:border-[#3a3e45] text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {giftName}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        value={aiTargetGift}
                        onChange={(e) => setAiTargetGift(e.target.value)}
                        placeholder="Custom gift item (e.g., teddy bear, roses, coffee, perfume)..."
                        className="w-full min-h-[36px] px-3 rounded-lg bg-white dark:bg-[#26292e] border border-slate-200 dark:border-[#363a40] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-rose-500"
                      />
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        Step 1 Address → Step 2 Tie to mood/setting → Step 3 Subtle wish (no emojis, no &ldquo;buy me&rdquo;, &ldquo;send me&rdquo;, credits, shipping, or money).
                      </p>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        {aiPreset === 'follow_up'
                          ? 'Last message / topic (auto-reads convo, or paste RU last message)'
                          : 'Topic or custom context (optional — auto-uses profile & last messages)'}
                      </label>
                      {aiPreset === 'follow_up' && activeConversation.messages.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const lastRuMsg = [...activeConversation.messages]
                              .reverse()
                              .find((m) => m.sender === 'client' && m.text.trim())
                              ?? activeConversation.messages[activeConversation.messages.length - 1];
                            if (lastRuMsg?.text) {
                              setAiExtraNote(`Last message from ${activeConversation.clientName}: ${lastRuMsg.text}`);
                            }
                          }}
                          className="text-[11px] font-semibold text-[#646bd9] hover:underline shrink-0"
                        >
                          Paste Last Msg
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={aiExtraNote}
                      onChange={(e) => setAiExtraNote(e.target.value)}
                      placeholder={
                        aiPreset === 'follow_up'
                          ? 'Paste last message here to personalize (220 chars, no dash, only ?)...'
                          : 'e.g. Weekend photography, evening coffee, playful greeting...'
                      }
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={aiLoading}
                    onClick={handleGenerateAi}
                    className="w-full min-h-[46px] rounded-xl bg-[#646bd9] hover:bg-[#575ec7] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
                  >
                    <Sparkles className={`w-4 h-4 ${aiLoading ? 'animate-spin' : ''}`} />
                    <span>{aiLoading ? 'Generating...' : 'Generate with AI'}</span>
                  </button>

                  <div ref={aiResultRef} className="space-y-2.5">
                    {aiError && (
                      <p className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
                        {aiError}
                      </p>
                    )}

                    {aiOutput && (() => {
                      const entries = parseAiEntries(aiOutput);
                      if (entries.length > 0) {
                        const targetBudget =
                          aiPreset === 'mood_provo'
                            ? 160
                            : aiPreset === 'wink_like'
                            ? Math.min(115, aiCharLimit)
                            : aiPreset === 'gift_pitch'
                            ? Math.min(149, aiCharLimit)
                            : aiPreset === 'chat_request'
                            ? Math.min(219, aiCharLimit)
                            : aiPreset === 'profile_opener'
                            ? Math.min(180, aiCharLimit)
                            : aiPreset === 'follow_up'
                            ? Math.min(220, aiCharLimit)
                            : aiCharLimit;
                        return (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                Tap Add to append or Replace to fill your reply box
                              </span>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(aiOutput);
                                    setAiCopied(true);
                                    setTimeout(() => setAiCopied(false), 2000);
                                  } catch {
                                    // ignore clipboard error
                                  }
                                }}
                                className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 inline-flex items-center gap-1"
                              >
                                {aiCopied ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                                <span>{aiCopied ? 'Copied' : 'Copy all'}</span>
                              </button>
                            </div>

                            <div className="space-y-2 max-h-96 overflow-y-auto pr-0.5">
                              {entries.map((entry, idx) => {
                                if (entry.kind === 'header') {
                                  return (
                                    <div
                                      key={`hdr-${idx}-${entry.text.slice(0, 12)}`}
                                      className="sticky top-0 z-10 px-3 py-1.5 rounded-lg bg-[#646bd9]/15 border border-[#646bd9]/30 text-[11px] font-semibold uppercase tracking-wide text-[#646bd9] dark:text-[#a8aef9] backdrop-blur-sm"
                                    >
                                      {entry.text}
                                    </div>
                                  );
                                }
                                const suggestion = entry.text;
                                const underMoodMin =
                                  aiPreset === 'mood_provo' && suggestion.length < 100;
                                const overLimit = suggestion.length > targetBudget;
                                return (
                                  <div
                                    key={`${idx}-${suggestion.slice(0, 12)}`}
                                    className="p-3 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] space-y-2"
                                  >
                                    <div className="flex items-start justify-between gap-2">
                                      <p className="text-xs text-slate-800 dark:text-slate-100 leading-relaxed">
                                        {suggestion}
                                      </p>
                                      <span
                                        className={`text-[10px] font-mono tabular-nums shrink-0 ${
                                          overLimit || underMoodMin
                                            ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                            : 'text-emerald-600 dark:text-emerald-400'
                                        }`}
                                      >
                                        {suggestion.length}/{targetBudget}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setDraft((prev) =>
                                            prev.trim() ? `${prev.trim()} ${suggestion}` : suggestion
                                          );
                                          setActiveSheet('none');
                                        }}
                                        className="flex-1 min-h-[38px] px-3 rounded-lg bg-[#646bd9] hover:bg-[#575ec7] text-white text-xs font-semibold"
                                      >
                                        + Add to Reply
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setDraft(suggestion);
                                          setActiveSheet('none');
                                        }}
                                        className="min-h-[38px] px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold"
                                      >
                                        Replace
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div className="space-y-2.5">
                          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#34383e] text-xs text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
                            {aiOutput}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setDraft((prev) =>
                                  prev.trim() ? `${prev.trim()} ${aiOutput}` : aiOutput
                                );
                                setActiveSheet('none');
                              }}
                              className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#646bd9] hover:bg-[#575ec7] text-white text-xs font-semibold"
                            >
                              + Add to Reply
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDraft(aiOutput);
                                setActiveSheet('none');
                              }}
                              className="min-h-[44px] px-3 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold"
                            >
                              Replace
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(aiOutput);
                                  setAiCopied(true);
                                  setTimeout(() => setAiCopied(false), 2000);
                                } catch {
                                  // ignore clipboard error
                                }
                              }}
                              className="min-h-[44px] px-3.5 rounded-xl bg-slate-100 dark:bg-[#2d3138] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                            >
                              {aiCopied ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              <span>{aiCopied ? 'Copied' : 'Copy'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}

              {activeSheet === 'templates' &&
                quickReplies.map((qr) => (
                  <button
                    key={qr.id}
                    type="button"
                    onClick={() => {
                      setDraft((prev) => (prev ? `${prev} ${qr.text}` : qr.text));
                      setActiveSheet('none');
                    }}
                    className="w-full text-left p-3.5 rounded-xl bg-slate-50 dark:bg-[#1e2024] hover:bg-slate-100 dark:hover:bg-[#2a2d32] border border-slate-200 dark:border-[#34383e]"
                  >
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      {qr.label} · <span className="font-normal text-slate-500">{qr.category}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{qr.text}</p>
                  </button>
                ))}

              {activeSheet === 'media' && (
                <div className="space-y-3">
                  {onSyncMedia && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {profileMedia.length} media files for {activeProfile?.name || 'TU'}
                      </span>
                      <button
                        type="button"
                        disabled={mediaLoading}
                        onClick={() =>
                          void onSyncMedia(activeConversation.tuId || activeConversation.profileId)
                        }
                        className="min-h-[32px] px-2.5 rounded-lg bg-slate-100 dark:bg-[#2b2e33] border border-slate-200 dark:border-[#3c4149] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${mediaLoading ? 'animate-spin' : ''}`} />
                        <span>{mediaLoading ? 'Fetching...' : 'Fetch Media'}</span>
                      </button>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    {profileMedia.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setAttachedAsset(item);
                          setActiveSheet('none');
                        }}
                        className="text-left rounded-xl overflow-hidden border border-slate-200 dark:border-[#34383e] bg-slate-50 dark:bg-[#1e2024]"
                      >
                        <div className="h-28 bg-slate-100 dark:bg-[#2a2d32] flex items-center justify-center">
                          {item.url ? (
                            <SafeImage src={item.url} alt={item.title} />
                          ) : (
                            <Mic className="w-6 h-6 text-slate-400" />
                          )}
                        </div>
                        <div className="p-2.5">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {item.title}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            {item.type} · ${item.price ?? 0}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {activeSheet === 'notes' && (
                <div className="space-y-3">
                  <textarea
                    rows={5}
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    placeholder="Write client notes..."
                    className="w-full p-3.5 rounded-xl bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateNote(activeConversation.id, noteDraft);
                      setActiveSheet('none');
                    }}
                    className="w-full min-h-[46px] rounded-xl bg-[#646bd9] hover:bg-[#575ec7] text-white font-semibold text-sm inline-flex items-center justify-center gap-2"
                  >
                    <Check className="w-4 h-4" />
                    Save Note
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {onGenerateMail && onSendMail && (
        <MailComposerModal
          open={mailComposerOpen}
          conversation={activeConversation}
          profile={activeProfile || null}
          profileMedia={profileMedia}
          mediaLoading={mediaLoading}
          onClose={() => setMailComposerOpen(false)}
          onSyncMedia={onSyncMedia}
          onFetchMailAndChatHistory={onFetchMailAndChatHistory}
          onGenerateMail={onGenerateMail}
          onSendMail={onSendMail}
        />
      )}
    </div>
  );
};
