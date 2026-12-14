import {useCallback, useEffect, useRef, useState} from 'react';
import {
  Bot,
  ChevronDown,
  FileSpreadsheet,
  FileText,
  Gift,
  HelpCircle,
  Image as ImageIcon,
  LayoutGrid,
  List,
  MessageSquare,
  MessageSquareText,
  MoreVertical,
  RefreshCw,
  Search,
  Send,
} from 'lucide-react';
import {
  INITIAL_CAMPAIGNS,
  INITIAL_CONVERSATIONS,
  INITIAL_MEDIA,
  INITIAL_PROFILES,
  INITIAL_SHIFTS,
  QUICK_REPLIES,
} from './data/initialData';
import {
  AccountAutoPilotSettings,
  AiPresetType,
  AssignedProfile,
  AutoPilotConfig,
  AutoPilotLogItem,
  AutoPilotPendingReply,
  ChatFilter,
  ChatMode,
  Conversation,
  FollowUpMeta,
  FollowUpReportRow,
  MediaAsset,
  ProfileMode,
  RuProfileDetails,
  SearchProfileCandidate,
  SendingCampaign,
  ShiftItem,
  TabKey,
} from './types';
import {MultichatView} from './components/MultichatView';
import {SearchView} from './components/SearchView';
import {SendingSection, SendingView} from './components/SendingView';
import {GalleryView} from './components/GalleryView';
import {OperatorHubView} from './components/OperatorHubView';
import {PWAInstallButton} from './components/PWAInstallButton';
import {OfflineIndicator} from './components/OfflineIndicator';
import {LoginScreen} from './components/LoginScreen';
import {AutoPilotModal} from './components/AutoPilotModal';
import {FollowUpReportModal} from './components/FollowUpReportModal';
import {
  fetchAllLiveMedia,
  fetchCommunicationInfo,
  fetchFilteredDialogs,
  fetchGeminiApiStatus,
  fetchLiveBalance,
  fetchLiveInbox,
  fetchLiveMedia,
  fetchLiveMessages,
  fetchMailAndChatHistory,
  fetchRuDetails,
  fetchSearchProfiles,
  fetchTuTalkedToHistory,
  formatPersonaSummary,
  GeminiApiStatus,
  generateAiCopy,
  generateHighQualityMail,
  hydrateCommunicationLimits,
  hydrateTuProfilesFromSite,
  loginToHelperApp,
  logoutFromHelperApp,
  normalizeProfiles,
  rpcCallOne,
  sendChatRequest,
  sendLiveMessage,
  summarizeFollowUpReport,
  syncLiveProfiles,
} from './services/helperApi';
import {
  checkAntiMisleadPolicy,
  detectEscalationForHumanReview,
  MAIL_SENDING_ENABLED,
} from './utils/policyGuard';

const STORAGE_CONVERSATIONS = 'helper_mobile_conversations_v1';
const STORAGE_CAMPAIGNS = 'helper_mobile_campaigns_v1';
const STORAGE_THEME = 'helper_mobile_theme_v1';
const STORAGE_OPERATOR = 'helper_mobile_operator_v1';
const STORAGE_AUTOPILOT = 'helper_mobile_autopilot_v1';
const STORAGE_FOLLOWUP_META = 'helper_mobile_followup_meta_v1';
const STORAGE_AUTOPILOT_FUP_TRACK = 'helper_mobile_autopilot_fup_v1';
const STORAGE_PERSONA_OVERRIDES = 'helper_mobile_persona_overrides_v1';
const FOLLOWUP_WAIT_MS = 20 * 60_000;
const MAX_NO_REPLY_FOLLOWUPS = 3;
const CHAT_CYCLE_MAX_LIMIT = 10;
const MAIL_CYCLE_MAX_LIMIT = 2;

interface AutoPilotFollowUpTrack {
  count: number;
  lastFollowUpAtMs: number;
  lastClientMsgId: string;
}

const DEFAULT_AUTOPILOT_CONFIG: AutoPilotConfig = {
  enabled: false,
  mode: 'auto_send',
  replyIncomingTasks: true,
  provoNewLimits: true,
  premiumVipOldConvo: true,
  nudgeUnanswered: false,
  profileId: 'all',
  profileMode: 'auto',
  useAsianAbbr: true,
  humanStyle: true,
  charLimit: 124,
  intervalSeconds: 15,
  followUpIntervalSeconds: 90,
  maxNoReplyFollowUps: 3,
  followUpOffline: true,
  minDelaySeconds: 2,
  maxDelaySeconds: 5,
  accountSettings: {},
};

function getAccountAutoPilotSettings(
  cfg: AutoPilotConfig,
  profileId: string
): AccountAutoPilotSettings {
  const custom = cfg.accountSettings?.[profileId];
  return {
    enabled: custom?.enabled !== false,
    chatMode: custom?.chatMode ?? 'auto',
    mode: custom?.mode,
  };
}

function extractSingleAiReply(raw: string, maxChars = 295): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const numbered = lines
    .map((l) => l.match(/^\d+[.)]\s+(.+)$/)?.[1]?.trim())
    .filter((item): item is string => Boolean(item));
  const chosen =
    numbered.length >= 2
      ? numbered[Math.floor(Math.random() * numbered.length)]
      : trimmed.replace(/^\d+[.)]\s+/, '').trim();
  const unquoted = chosen.replace(/^["']+|["']+$/g, '').trim();
  if (unquoted.length <= maxChars) return unquoted;
  const sliced = unquoted.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > 40 ? sliced.slice(0, lastSpace) : sliced).trim();
}

function normalizeReplySignature(text: string, clientName?: string): string {
  let clean = text.toLowerCase().trim();
  if (clientName) {
    const first = clientName.trim().split(/\s+/)[0]?.toLowerCase();
    if (first && first.length >= 2) {
      clean = clean.replace(new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), '');
    }
  }
  return clean
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b([a-z0-9]+)\b/g, (word) => word.replace(/([a-z])\1+/g, '$1'))
    .replace(/\s+/g, ' ')
    .trim();
}

function isDuplicateAutoPilotReply(
  candidateText: string,
  threadMsgs: Conversation['messages'],
  clientName: string,
  logs: AutoPilotLogItem[]
): boolean {
  const normA = normalizeReplySignature(candidateText, clientName);
  if (!normA) return false;
  const wordsA = normA.split(' ').filter((w) => w.length >= 1);
  const open2A = wordsA.slice(0, 2).join(' ');
  const open3A = wordsA.slice(0, 3).join(' ');
  const open4A = wordsA.slice(0, 4).join(' ');
  const setA = new Set(wordsA.filter((w) => w.length >= 2));

  const historyPool = [
    ...threadMsgs.filter((m) => m.sender === 'operator').slice(-8).map((m) => m.text),
    ...logs.filter((l) => l.status === 'sent' || l.status === 'drafted').slice(0, 15).map((l) => l.text),
  ];

  for (const prev of historyPool) {
    const normB = normalizeReplySignature(prev, clientName);
    if (!normB) continue;
    if (normA === normB) return true;
    const wordsB = normB.split(' ').filter((w) => w.length >= 1);
    const open2B = wordsB.slice(0, 2).join(' ');
    const open3B = wordsB.slice(0, 3).join(' ');
    const open4B = wordsB.slice(0, 4).join(' ');
    if (open2A.length >= 7 && open2A === open2B) return true;
    if (open3A.length >= 9 && open3A === open3B) return true;
    if (open4A.length >= 12 && open4A === open4B) return true;
    if (wordsA.length >= 4 && wordsB.length >= 4) {
      const setB = new Set(wordsB.filter((w) => w.length >= 2));
      let intersection = 0;
      for (const w of setA) {
        if (setB.has(w)) intersection += 1;
      }
      const union = setA.size + setB.size - intersection;
      if (union > 0 && intersection / union >= 0.65) return true;
    }
  }
  return false;
}

function formatRuSummary(details?: RuProfileDetails, conv?: Conversation): string {
  if (!details && !conv) return '';
  const parts: string[] = [];
  if (details?.age) parts.push(`Age: ${details.age}`);
  const loc = [details?.city, details?.country].filter(Boolean).join(', ');
  if (loc) parts.push(`Location: ${loc}`);
  if (details?.occupation) parts.push(`Work / Occupation: ${details.occupation}`);
  if (details?.education) parts.push(`Education: ${details.education}`);
  if (details?.platform) parts.push(`Platform: ${details.platform}`);
  if (details?.mood) parts.push(`Mood: ${details.mood}`);
  if (details?.maritalStatus) parts.push(`Status: ${details.maritalStatus}`);
  if (details?.hobbies?.length) parts.push(`Interests: ${details.hobbies.join(', ')}`);
  if (details?.about) parts.push(`Bio / About: ${details.about}`);
  if (conv?.note) parts.push(`Operator Note: ${conv.note}`);
  return parts.join('\n');
}

function parsePairFromConversation(conv: Conversation | undefined, fallbackId: string) {
  if (conv?.tuId && conv?.ruId) {
    return {
      tuId: conv.tuId,
      ruId: conv.ruId,
      channel: conv.channel ?? 'chat',
      taskId: conv.taskId,
    };
  }
  const parts = fallbackId.split('_');
  if (parts.length === 3 && (parts[0] === 'chat' || parts[0] === 'mail')) {
    return {
      tuId: parts[1],
      ruId: parts[2],
      channel: parts[0] as 'chat' | 'mail',
      taskId: conv?.taskId,
    };
  }
  return {
    tuId: parts[0] ?? '',
    ruId: parts[1] ?? '',
    channel: 'chat' as const,
    taskId: conv?.taskId,
  };
}

function isRealChatText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return Boolean(lower && lower !== 'open chat history' && lower !== 'open mail history');
}

function inferCycleLimits(conv: Conversation): {chatLimitsLeft: number; mailLimitsLeft: number} {
  const realMsgs = conv.messages.filter((m) => isRealChatText(m.text));
  const lastReal = realMsgs[realMsgs.length - 1];
  const hasClient = realMsgs.some((m) => m.sender === 'client');
  const hasOperator = realMsgs.some((m) => m.sender === 'operator');

  let trailingOps = 0;
  for (let i = realMsgs.length - 1; i >= 0; i--) {
    if (realMsgs[i].sender === 'operator') trailingOps += 1;
    else break;
  }

  let fallbackChat = conv.chatLimitsLeft;
  if (fallbackChat === undefined) {
    if (lastReal?.sender === 'client' || conv.isIncomingTask || conv.isUnanswered) {
      fallbackChat = CHAT_CYCLE_MAX_LIMIT;
    } else if (hasOperator) {
      fallbackChat = Math.max(0, CHAT_CYCLE_MAX_LIMIT - trailingOps);
    } else {
      fallbackChat = conv.isNewLimit ? 1 : CHAT_CYCLE_MAX_LIMIT;
    }
  }

  let fallbackMail = conv.mailLimitsLeft;
  if (fallbackMail === undefined) {
    if (lastReal?.sender === 'client' || hasClient || conv.isTuHistory || conv.isPremium || conv.isVip) {
      fallbackMail = MAIL_CYCLE_MAX_LIMIT;
    } else {
      fallbackMail = 0;
    }
  }

  return {
    chatLimitsLeft: Math.max(0, fallbackChat),
    mailLimitsLeft: Math.max(0, fallbackMail),
  };
}

function formatReportDateYmd(ms?: number): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatReportDateTime(ms?: number, fallbackTime?: string): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) {
    return fallbackTime || 'Recent';
  }
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) {
    return fallbackTime || 'Recent';
  }
  const datePart = d.toLocaleDateString([], {month: 'short', day: 'numeric', year: 'numeric'});
  const timePart = d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', hour12: false});
  return `${datePart} · ${timePart}`;
}

function classifyFollowUpCategory(conv: Conversation): 'NEW' | 'OLD' {
  const realMsgs = conv.messages.filter((m) => isRealChatText(m.text));
  const clientMsgs = realMsgs.filter((m) => m.sender === 'client');
  const firstDay = formatReportDateYmd(realMsgs[0]?.timestampMs);
  const lastDay = formatReportDateYmd(
    realMsgs[realMsgs.length - 1]?.timestampMs ?? conv.lastMessageAtMs
  );
  const spansMultipleDays = Boolean(firstDay && lastDay && firstDay !== lastDay);
  const hasOldSignals =
    Boolean(conv.isTuHistory || conv.isPremium || conv.isVip || conv.totalSpent > 0) ||
    spansMultipleDays ||
    (clientMsgs.length >= 2 && !conv.isNewLimit) ||
    (clientMsgs.length >= 1 && !conv.isNewLimit && conv.incomingLabel !== 'New limits');
  return hasOldSignals ? 'OLD' : 'NEW';
}

function buildLocalFollowUpSummary(conv: Conversation, lastReply: string): string {
  const realMsgs = conv.messages.filter((m) => isRealChatText(m.text));
  const clientMsgs = realMsgs.filter((m) => m.sender === 'client');
  const opMsgs = realMsgs.filter((m) => m.sender === 'operator');
  const lastClientText = clientMsgs[clientMsgs.length - 1]?.text?.trim();
  const replyPreview = (lastReply || opMsgs[opMsgs.length - 1]?.text || '').trim();
  const trimClip = (s: string, max = 95) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

  if (lastClientText && replyPreview) {
    return `${conv.clientName} said "${trimClip(lastClientText, 85)}" — followed up with "${trimClip(replyPreview, 85)}".`;
  }
  if (replyPreview) {
    return `Sent ${classifyFollowUpCategory(conv) === 'NEW' ? 'new-RU outreach' : 'old-RU follow-up'}: "${trimClip(replyPreview, 110)}".`;
  }
  return `Talked to ${conv.clientName} (${realMsgs.length || conv.messages.length} messages on record).`;
}

export default function App() {
  const [authMode, setAuthMode] = useState<'login' | 'live' | 'demo'>('login');
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [connectedEmail, setConnectedEmail] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [syncingLive, setSyncingLive] = useState(false);
  const [filterLoading, setFilterLoading] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [tuSyncLoading, setTuSyncLoading] = useState(false);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [conversationsCursor, setConversationsCursor] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<TabKey>('chats');
  const [sendingSection, setSendingSection] = useState<SendingSection>('sendings');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [searchCandidates, setSearchCandidates] = useState<SearchProfileCandidate[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [requestedRuKeys, setRequestedRuKeys] = useState<Set<string>>(() => new Set());
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedConversationId;
  const repliedTasksGraceRef = useRef<
    Map<string, {until: number; taskId?: string; previewSignature?: string}>
  >(new Map());

  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const saved = localStorage.getItem(STORAGE_THEME);
    if (saved !== null) return saved === 'dark';
    return true;
  });

  const [liveProfiles, setLiveProfiles] = useState<AssignedProfile[]>([]);
  const [personaOverrides, setPersonaOverrides] = useState<Record<string, Partial<AssignedProfile>>>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_PERSONA_OVERRIDES);
      if (raw) return JSON.parse(raw) as Record<string, Partial<AssignedProfile>>;
    } catch {
      // ignore corrupted storage
    }
    return {};
  });
  const [liveConversations, setLiveConversations] = useState<Conversation[]>([]);
  const liveConversationsRef = useRef<Conversation[]>([]);
  liveConversationsRef.current = liveConversations;

  const [liveMedia, setLiveMedia] = useState<MediaAsset[]>([]);
  const [liveShifts, setLiveShifts] = useState<ShiftItem[]>([]);

  const [demoConversations, setDemoConversations] = useState<Conversation[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_CONVERSATIONS);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore corrupted storage
    }
    return INITIAL_CONVERSATIONS;
  });
  const demoConversationsRef = useRef<Conversation[]>([]);
  demoConversationsRef.current = demoConversations;

  const [campaigns, setCampaigns] = useState<SendingCampaign[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_CAMPAIGNS);
      if (raw) {
        const parsed = JSON.parse(raw) as SendingCampaign[];
        return Array.isArray(parsed) ? parsed.map((c) => ({...c, active: false})) : INITIAL_CAMPAIGNS;
      }
    } catch {
      // ignore corrupted storage
    }
    return INITIAL_CAMPAIGNS.map((c) => ({...c, active: false}));
  });

  const [operatorProfile, setOperatorProfile] = useState<{name: string; cabinet: string}>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_OPERATOR);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore corrupted storage
    }
    return {name: 'Operator', cabinet: 'Cabinet A'};
  });

  const [autoPilotConfig, setAutoPilotConfig] = useState<AutoPilotConfig>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_AUTOPILOT);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AutoPilotConfig>;
        return {...DEFAULT_AUTOPILOT_CONFIG, ...parsed, enabled: false};
      }
    } catch {
      // ignore corrupted storage
    }
    return DEFAULT_AUTOPILOT_CONFIG;
  });
  const [autoPilotOpen, setAutoPilotOpen] = useState(false);
  const autoPilotConfigRef = useRef<AutoPilotConfig>(autoPilotConfig);
  autoPilotConfigRef.current = autoPilotConfig;
  const authModeRef = useRef(authMode);
  authModeRef.current = authMode;
  const autoPilotDraftsRef = useRef<Record<string, string>>({});
  const [autoPilotBusy, setAutoPilotBusy] = useState(false);
  const [autoPilotStatus, setAutoPilotStatus] = useState<string | null>(null);
  const [autoPilotError, setAutoPilotError] = useState<string | null>(null);
  const [autoPilotPending, setAutoPilotPending] = useState<AutoPilotPendingReply | null>(null);
  const autoPilotPendingRef = useRef<AutoPilotPendingReply | null>(null);
  autoPilotPendingRef.current = autoPilotPending;
  const pendingSendTimerRef = useRef<number | null>(null);
  const [geminiStatus, setGeminiStatus] = useState<GeminiApiStatus | null>(null);
  const [autoPilotLogs, setAutoPilotLogs] = useState<AutoPilotLogItem[]>([]);
  const [autoPilotDrafts, setAutoPilotDrafts] = useState<Record<string, string>>({});
  autoPilotDraftsRef.current = autoPilotDrafts;
  const escalatedConvIdsRef = useRef<Map<string, string>>(new Map());
  const processedIncomingRef = useRef<Set<string>>(new Set());
  const [followUpMeta, setFollowUpMeta] = useState<Record<string, FollowUpMeta>>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_FOLLOWUP_META);
      if (raw) return JSON.parse(raw) as Record<string, FollowUpMeta>;
    } catch {
      // ignore corrupted storage
    }
    return {};
  });
  const [reportOpen, setReportOpen] = useState(false);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportFetchingSite, setReportFetchingSite] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportAiSummaries, setReportAiSummaries] = useState<Record<string, string>>({});
  const autoPilotRunningRef = useRef(false);
  const autoPilotCooldownRef = useRef<
    Map<string, {until: number; lastClientMsgId: string; lastTaskId: string}>
  >(new Map());
  const followUpTrackRef = useRef<Map<string, AutoPilotFollowUpTrack>>(
    (() => {
      const map = new Map<string, AutoPilotFollowUpTrack>();
      try {
        const raw = localStorage.getItem(STORAGE_AUTOPILOT_FUP_TRACK);
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, AutoPilotFollowUpTrack>;
          const cutoff = Date.now() - 48 * 60 * 60_000;
          for (const [k, v] of Object.entries(parsed)) {
            if (v && typeof v.count === 'number' && v.lastFollowUpAtMs > cutoff) {
              map.set(k, v);
            }
          }
        }
      } catch {
        // ignore storage errors
      }
      return map;
    })()
  );
  const saveFollowUpTrack = () => {
    try {
      const obj: Record<string, AutoPilotFollowUpTrack> = {};
      followUpTrackRef.current.forEach((v, k) => {
        obj[k] = v;
      });
      localStorage.setItem(STORAGE_AUTOPILOT_FUP_TRACK, JSON.stringify(obj));
    } catch {
      // ignore storage errors
    }
  };
  const lastFollowUpSentAtRef = useRef<number>(0);
  const autoPilotStepRef = useRef<(manualTrigger?: boolean) => Promise<void>>(async () => {});

  const refreshGeminiStatus = useCallback(async () => {
    const st = await fetchGeminiApiStatus();
    setGeminiStatus(st);
  }, []);

  const cancelPendingAutoPilot = useCallback((reasonText = 'Cancelled pending reply') => {
    if (pendingSendTimerRef.current !== null) {
      window.clearTimeout(pendingSendTimerRef.current);
      pendingSendTimerRef.current = null;
    }
    const pending = autoPilotPendingRef.current;
    if (pending) {
      setAutoPilotPending(null);
      const timeStr = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      setAutoPilotLogs((prev) => [
        {
          id: `ap-cancel-${Date.now()}`,
          conversationId: pending.conversationId,
          profileId: pending.profileId,
          clientName: pending.clientName,
          profileName: pending.profileName,
          reason: pending.reason,
          text: `${reasonText}: "${pending.text}"`,
          timestamp: timeStr,
          status: 'cancelled',
        },
        ...prev.slice(0, 39),
      ]);
      setAutoPilotStatus(`Cancelled pending reply to ${pending.clientName}`);
    }
  }, []);

  useEffect(() => {
    void refreshGeminiStatus();
  }, [refreshGeminiStatus]);

  useEffect(() => {
    const pending = autoPilotPendingRef.current;
    if (!pending) return;
    const accEnabled = getAccountAutoPilotSettings(autoPilotConfig, pending.profileId).enabled;
    if (!autoPilotConfig.enabled || !accEnabled) {
      cancelPendingAutoPilot('Stopped — cancelled pending reply');
    }
  }, [autoPilotConfig.enabled, autoPilotConfig.accountSettings, cancelPendingAutoPilot]);

  useEffect(() => {
    return () => {
      if (pendingSendTimerRef.current !== null) {
        window.clearTimeout(pendingSendTimerRef.current);
        pendingSendTimerRef.current = null;
      }
    };
  }, []);
  const [campaignNextRunAt, setCampaignNextRunAt] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {};
    const now = Date.now();
    for (const c of campaigns) {
      if (c.active) {
        initial[c.id] = now + (c.countdownSeconds ?? 244) * 1000;
      }
    }
    return initial;
  });
  const campaignTickRef = useRef<() => void>(() => {});
  const campaignSentHistoryRef = useRef<Map<string, Set<string>>>(new Map());
  const campaignSeqIndexRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem(STORAGE_THEME, isDark ? 'dark' : 'light');

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isDark ? '#1b1d20' : '#F8FAFC');
    }
  }, [isDark]);

  useEffect(() => {
    localStorage.setItem(STORAGE_CONVERSATIONS, JSON.stringify(demoConversations));
  }, [demoConversations]);

  useEffect(() => {
    localStorage.setItem(STORAGE_CAMPAIGNS, JSON.stringify(campaigns));
  }, [campaigns]);

  useEffect(() => {
    localStorage.setItem(STORAGE_OPERATOR, JSON.stringify(operatorProfile));
  }, [operatorProfile]);

  useEffect(() => {
    localStorage.setItem(STORAGE_AUTOPILOT, JSON.stringify({...autoPilotConfig, enabled: false}));
  }, [autoPilotConfig]);

  useEffect(() => {
    localStorage.setItem(STORAGE_FOLLOWUP_META, JSON.stringify(followUpMeta));
  }, [followUpMeta]);

  useEffect(() => {
    localStorage.setItem(STORAGE_PERSONA_OVERRIDES, JSON.stringify(personaOverrides));
  }, [personaOverrides]);

  const pruneEmptyPersonaOverrides = useCallback(() => {
    setPersonaOverrides((prev) => {
      let changed = false;
      const next: Record<string, Partial<AssignedProfile>> = {};
      for (const [pid, ov] of Object.entries(prev)) {
        if (!ov) continue;
        const cleaned: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(ov)) {
          if (v === undefined) {
            changed = true;
            continue;
          }
          if (typeof v === 'string' && v.trim() === '') {
            changed = true;
            continue;
          }
          if (Array.isArray(v) && v.length === 0) {
            changed = true;
            continue;
          }
          cleaned[k] = v;
        }
        if (Object.keys(cleaned).length > 0) {
          next[pid] = cleaned as Partial<AssignedProfile>;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const handleUpdateProfilePersona = (profileId: string, patch: Partial<AssignedProfile>) => {
    setPersonaOverrides((prev) => ({
      ...prev,
      [profileId]: {...(prev[profileId] ?? {}), ...patch},
    }));
  };

  const getConvPreviewSignature = (conv?: Conversation): string => {
    if (!conv) return '';
    let lastClient: Conversation['messages'][number] | undefined;
    for (let i = conv.messages.length - 1; i >= 0; i--) {
      if (conv.messages[i].sender === 'client') {
        lastClient = conv.messages[i];
        break;
      }
    }
    return `${lastClient?.id ?? ''}|${lastClient?.text ?? ''}|${conv.taskCreatedAtMs ?? ''}`;
  };

  const isTaskInGrace = (conv: Conversation, now: number): boolean => {
    if (conv.taskId) {
      const graceByTask = repliedTasksGraceRef.current.get(conv.taskId);
      if (graceByTask && graceByTask.until > now) return true;
    }
    const graceByConv = repliedTasksGraceRef.current.get(conv.id);
    if (!graceByConv || graceByConv.until <= now) return false;
    if (conv.isIncomingTask) {
      if (conv.taskId && graceByConv.taskId && conv.taskId !== graceByConv.taskId) {
        return false;
      }
      if (conv.taskId && !graceByConv.taskId) {
        return false;
      }
      const sig = getConvPreviewSignature(conv);
      if (sig && graceByConv.previewSignature && sig !== graceByConv.previewSignature) {
        return false;
      }
    }
    return true;
  };

  const mergeConversationsPreservingHistory = (
    incomingList: Conversation[],
    prevList: Conversation[]
  ) => {
    const prevMap = new Map(prevList.map((c) => [c.id, c]));
    const seen = new Set<string>();
    const merged: Conversation[] = [];
    const now = Date.now();

    for (const next of incomingList) {
      seen.add(next.id);
      const old = prevMap.get(next.id);
      const isRepliedInGrace = isTaskInGrace(next, now);
      const isExpiredTask = next.taskExpiresAt !== undefined && next.taskExpiresAt <= now;
      const sanitizedTaskFlags =
        isRepliedInGrace || isExpiredTask
          ? {
              isIncomingTask: false,
              taskTimer: undefined,
              taskExpiresAt: undefined,
              taskCreatedAtMs: undefined,
              taskIncomingTime: undefined,
            }
          : {
              taskCreatedAtMs:
                next.taskCreatedAtMs ??
                old?.taskCreatedAtMs ??
                (next.isIncomingTask ? now : undefined),
              taskIncomingTime:
                next.taskIncomingTime && next.taskIncomingTime !== 'Now'
                  ? next.taskIncomingTime
                  : old?.taskIncomingTime,
            };

      if (old && old.messages.length > 1) {
        const latestPreview = next.messages[0];
        const normPreview = latestPreview?.text?.trim().toLowerCase() ?? '';
        const alreadyInRecent =
          Boolean(latestPreview) &&
          old.messages.slice(-5).some(
            (m) =>
              m.id === latestPreview.id ||
              (m.sender === latestPreview.sender && m.text.trim().toLowerCase() === normPreview)
          );
        const hasNewPreview =
          Boolean(latestPreview) &&
          (next.isIncomingTask || next.lastMessageTime !== old.lastMessageTime) &&
          !alreadyInRecent;
        const hasNewClientReply =
          hasNewPreview && latestPreview?.sender === 'client';

        if (hasNewClientReply && latestPreview) {
          followUpTrackRef.current.set(next.id, {
            count: 0,
            lastFollowUpAtMs: 0,
            lastClientMsgId: latestPreview.id,
          });
        }

        merged.push({
          ...next,
          ...sanitizedTaskFlags,
          chatLimitsLeft: hasNewClientReply
            ? next.chatLimitsLeft ?? CHAT_CYCLE_MAX_LIMIT
            : next.chatLimitsLeft ?? old.chatLimitsLeft,
          mailLimitsLeft: hasNewClientReply
            ? next.mailLimitsLeft ?? MAIL_CYCLE_MAX_LIMIT
            : next.mailLimitsLeft ?? old.mailLimitsLeft,
          profileDetails: next.profileDetails ?? old.profileDetails,
          messages: hasNewPreview ? [...old.messages, latestPreview] : old.messages,
        });
      } else {
        const lastNextMsg = next.messages[next.messages.length - 1];
        const clientResponded =
          Boolean(lastNextMsg?.sender === 'client') && Boolean(old && old.messages.some((m) => m.sender === 'operator'));
        merged.push({
          ...next,
          ...sanitizedTaskFlags,
          chatLimitsLeft: clientResponded
            ? next.chatLimitsLeft ?? CHAT_CYCLE_MAX_LIMIT
            : next.chatLimitsLeft ?? old?.chatLimitsLeft,
          mailLimitsLeft: clientResponded
            ? next.mailLimitsLeft ?? MAIL_CYCLE_MAX_LIMIT
            : next.mailLimitsLeft ?? old?.mailLimitsLeft,
          profileDetails: next.profileDetails ?? old?.profileDetails,
        });
      }
    }

    // Keep previously paginated older conversations not in the top refresh page
    for (const old of prevList) {
      if (!seen.has(old.id)) {
        const isExpiredOld = old.taskExpiresAt !== undefined && old.taskExpiresAt <= now;
        merged.push(
          isExpiredOld
            ? {
                ...old,
                isIncomingTask: false,
                taskTimer: undefined,
                taskExpiresAt: undefined,
                taskCreatedAtMs: undefined,
                taskIncomingTime: undefined,
              }
            : old
        );
      }
    }

    return merged;
  };

  const loadLiveWorkspace = useCallback(
    async (token: string, profilesToUse: AssignedProfile[], silent = false) => {
      if (!silent) setSyncingLive(true);
      try {
        const syncedProfiles = silent
          ? profilesToUse
          : await syncLiveProfiles(token, profilesToUse);
        if (!silent) {
          setLiveProfiles(syncedProfiles);
          pruneEmptyPersonaOverrides();
        }

        const tuIds = syncedProfiles.map((p) => p.id);
        const [
          inboxPage,
          balanceShifts,
          mediaItems,
          savedDialogs,
          newLimitDialogs,
          premiumDialogs,
          vipDialogs,
        ] = await Promise.all([
          fetchLiveInbox(token, tuIds),
          silent ? Promise.resolve(null) : fetchLiveBalance(token),
          !silent && tuIds.length > 0 ? fetchAllLiveMedia(token, tuIds) : Promise.resolve(null),
          !silent ? fetchFilteredDialogs(token, tuIds, 'saved').catch(() => []) : Promise.resolve([]),
          !silent ? fetchFilteredDialogs(token, tuIds, 'new_limits').catch(() => []) : Promise.resolve([]),
          !silent ? fetchFilteredDialogs(token, tuIds, 'premium').catch(() => []) : Promise.resolve([]),
          !silent ? fetchFilteredDialogs(token, tuIds, 'vip').catch(() => []) : Promise.resolve([]),
        ]);

        const mergeExtras = (baseList: Conversation[]) => {
          const map = new Map(baseList.map((c) => [c.id, c]));
          for (const extra of [...savedDialogs, ...newLimitDialogs, ...premiumDialogs, ...vipDialogs]) {
            const existing = map.get(extra.id);
            if (existing) {
              map.set(extra.id, {
                ...existing,
                chatLimitsLeft: existing.chatLimitsLeft ?? extra.chatLimitsLeft,
                mailLimitsLeft: existing.mailLimitsLeft ?? extra.mailLimitsLeft,
                isBookmarked: existing.isBookmarked || extra.isBookmarked,
                isNewLimit: existing.isNewLimit || extra.isNewLimit,
                isPremium: existing.isPremium || extra.isPremium,
                isVip: existing.isVip || extra.isVip,
                incomingLabel: existing.incomingLabel || extra.incomingLabel,
                isIncomingTask: existing.isIncomingTask || extra.isIncomingTask,
              });
            } else {
              map.set(extra.id, extra);
            }
          }
          return Array.from(map.values());
        };

        const mergedForLimits = silent
          ? inboxPage.conversations
          : mergeExtras(inboxPage.conversations);

        setLiveConversations((prev) =>
          mergeConversationsPreservingHistory(mergedForLimits, prev)
        );
        if (!silent) {
          setConversationsCursor(inboxPage.nextCursor);
          if (balanceShifts) setLiveShifts(balanceShifts);
          if (mediaItems) setLiveMedia(mediaItems);
          if (
            typeof window !== 'undefined' &&
            window.innerWidth >= 1024 &&
            !selectedIdRef.current &&
            inboxPage.conversations[0]
          ) {
            setSelectedConversationId(inboxPage.conversations[0].id);
          }

          void hydrateCommunicationLimits(token, mergedForLimits, 25).then((limitsMap) => {
            if (limitsMap.size === 0) return;
            setLiveConversations((prev) =>
              prev.map((c) => {
                const info = limitsMap.get(c.id);
                if (!info) return c;
                return {
                  ...c,
                  chatLimitsLeft: info.chatLimitsLeft ?? c.chatLimitsLeft,
                  mailLimitsLeft: info.mailLimitsLeft ?? c.mailLimitsLeft,
                  isBookmarked: info.isBookmarked ?? c.isBookmarked,
                  isOnline: info.isOnline ?? c.isOnline,
                  totalSpent: info.totalSpent ?? c.totalSpent,
                };
              })
            );
          });
        }

        // Also refresh messages in the currently open thread during background sync
        if (silent && selectedIdRef.current) {
          const openId = selectedIdRef.current;
          const openConv = liveConversationsRef.current.find((c) => c.id === openId);
          const {tuId, ruId, channel} = parsePairFromConversation(openConv, openId);
          if (tuId && ruId) {
            const msgs = await fetchLiveMessages(token, tuId, ruId, channel);
            if (msgs.length > 0) {
              const prevLast = openConv?.messages[openConv.messages.length - 1];
              const nextLast = msgs[msgs.length - 1];
              const ruJustReplied =
                nextLast?.sender === 'client' &&
                (prevLast?.id !== nextLast.id || prevLast?.sender !== 'client');
              if (ruJustReplied && nextLast) {
                followUpTrackRef.current.set(openId, {
                  count: 0,
                  lastFollowUpAtMs: 0,
                  lastClientMsgId: nextLast.id,
                });
                saveFollowUpTrack();
              }
              setLiveConversations((prev) =>
                prev.map((c) =>
                  c.id === openId
                    ? {
                        ...c,
                        chatLimitsLeft: ruJustReplied ? CHAT_CYCLE_MAX_LIMIT : c.chatLimitsLeft,
                        mailLimitsLeft: ruJustReplied ? MAIL_CYCLE_MAX_LIMIT : c.mailLimitsLeft,
                        messages: msgs,
                      }
                    : c
                )
              );
            }
          }
        }

        setSyncError(!silent && inboxPage.listError ? inboxPage.listError : null);
      } catch (err) {
        if (!silent) {
          setSyncError(
            err instanceof Error ? err.message : 'Failed to sync helper-app.com data.'
          );
        }
      } finally {
        if (!silent) setSyncingLive(false);
      }
    },
    [pruneEmptyPersonaOverrides]
  );

  // Automatic fast live polling for incoming messages/tasks while signed in
  useEffect(() => {
    if (authMode !== 'live' || !sessionToken) return;
    const pollMs = autoPilotConfig.enabled && autoPilotConfig.replyIncomingTasks ? 3000 : 5000;
    const timer = setInterval(() => {
      void loadLiveWorkspace(sessionToken, liveProfiles, true);
    }, pollMs);
    return () => clearInterval(timer);
  }, [
    authMode,
    sessionToken,
    liveProfiles,
    loadLiveWorkspace,
    autoPilotConfig.enabled,
    autoPilotConfig.replyIncomingTasks,
  ]);

  const hasPendingIncomingTask = (list: Conversation[]) => {
    if (pendingSendTimerRef.current !== null) return false;
    const now = Date.now();
    const cfg = autoPilotConfigRef.current;
    return list.some((conv) => {
      if (!conv.isIncomingTask || conv.isBlocked) return false;
      const subLower = (conv.taskSubType || '').toLowerCase();
      const labelLower = (conv.incomingLabel || '').toLowerCase();
      if (
        conv.channel === 'mail' ||
        subLower.includes('mail') ||
        subLower.includes('letter') ||
        labelLower.includes('mail')
      ) {
        return false;
      }
      if (cfg.profileId !== 'all' && conv.profileId !== cfg.profileId) return false;
      const accCfg = getAccountAutoPilotSettings(cfg, conv.profileId);
      if (!accCfg.enabled) return false;
      if (conv.chatLimitsLeft === 0) return false;
      if (conv.taskExpiresAt !== undefined && conv.taskExpiresAt <= now) return false;
      if (isTaskInGrace(conv, now)) return false;
      const effectiveDeliveryMode = accCfg.mode ?? cfg.mode;
      if (effectiveDeliveryMode === 'auto_draft' && autoPilotDraftsRef.current[conv.id]) {
        return false;
      }

      let clientMsgId = 'none';
      for (let i = conv.messages.length - 1; i >= 0; i--) {
        if (conv.messages[i].sender === 'client') {
          clientMsgId = conv.messages[i].id;
          break;
        }
      }
      if (escalatedConvIdsRef.current.get(conv.id) === clientMsgId) {
        return false;
      }
      const taskKey = conv.taskId || 'incoming';
      const eventSig = `${conv.id}:${clientMsgId}:${taskKey}`;
      if (processedIncomingRef.current.has(eventSig)) {
        return false;
      }
      const cooled = autoPilotCooldownRef.current.get(conv.id);
      if (
        cooled &&
        cooled.until > now &&
        cooled.lastClientMsgId === clientMsgId &&
        cooled.lastTaskId === taskKey
      ) {
        return false;
      }
      return true;
    });
  };

  // Trigger ASAP whenever an unhandled incoming task appears while Auto Pilot is ON
  useEffect(() => {
    if (!autoPilotConfig.enabled || !autoPilotConfig.replyIncomingTasks || authMode === 'login') {
      return;
    }
    const list = authMode === 'live' ? liveConversations : demoConversations;
    if (
      !hasPendingIncomingTask(list) ||
      autoPilotRunningRef.current ||
      pendingSendTimerRef.current !== null
    ) {
      return;
    }
    const asapTimer = setTimeout(() => {
      void autoPilotStepRef.current();
    }, 200);
    return () => clearTimeout(asapTimer);
  }, [
    authMode,
    liveConversations,
    demoConversations,
    autoPilotConfig.enabled,
    autoPilotConfig.replyIncomingTasks,
    autoPilotConfig.profileId,
    autoPilotConfig.mode,
    autoPilotConfig.accountSettings,
    autoPilotDrafts,
  ]);

  // Optional Auto Pilot background loop
  useEffect(() => {
    if (!autoPilotConfig.enabled || authMode === 'login') return;
    const kick = setTimeout(() => {
      void autoPilotStepRef.current();
    }, 1000);
    const interval = setInterval(() => {
      void autoPilotStepRef.current();
    }, Math.max(5, autoPilotConfig.intervalSeconds) * 1000);
    return () => {
      clearTimeout(kick);
      clearInterval(interval);
    };
  }, [autoPilotConfig.enabled, autoPilotConfig.intervalSeconds, authMode]);

  // Active Sendings live countdown dispatch loop
  useEffect(() => {
    if (authMode === 'login') return;
    const hasActive = campaigns.some((c) => c.active);
    if (!hasActive) return;
    const timer = setInterval(() => {
      campaignTickRef.current();
    }, 1000);
    return () => clearInterval(timer);
  }, [authMode, campaigns]);

  const handleLoadMoreConversations = async () => {
    if (!sessionToken || !conversationsCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const tuIds = liveProfiles.map((p) => p.id);
      const nextPage = await fetchLiveInbox(sessionToken, tuIds, conversationsCursor);
      setLiveConversations((prev) => {
        const existingIds = new Set(prev.map((c) => c.id));
        const extra = nextPage.conversations.filter((c) => !existingIds.has(c.id));
        return [...prev, ...extra];
      });
      setConversationsCursor(nextPage.nextCursor);
    } catch (err) {
      setSyncError(
        err instanceof Error ? err.message : 'Unable to load older conversations.'
      );
    } finally {
      setLoadingMore(false);
    }
  };

  const handleFilterConversations = async (nextFilter: ChatFilter) => {
    if (authMode !== 'live' || !sessionToken) return;
    setFilterLoading(true);
    try {
      const tuIds = liveProfiles.map((p) => p.id);
      const filteredList = await fetchFilteredDialogs(sessionToken, tuIds, nextFilter);
      if (filteredList.length === 0) return;

      setLiveConversations((prev) => {
        const prevMap = new Map(prev.map((c) => [c.id, c]));
        const nextMap = new Map(prev.map((c) => [c.id, c]));
        for (const item of filteredList) {
          const old = prevMap.get(item.id);
          if (old) {
            nextMap.set(item.id, {
              ...old,
              chatLimitsLeft: item.chatLimitsLeft ?? old.chatLimitsLeft,
              mailLimitsLeft: item.mailLimitsLeft ?? old.mailLimitsLeft,
              isNewLimit: old.isNewLimit || item.isNewLimit,
              isVip: old.isVip || item.isVip,
              isPremium: old.isPremium || item.isPremium,
              isBookmarked: old.isBookmarked || item.isBookmarked,
              isUnanswered: old.isUnanswered || item.isUnanswered,
              isGiftEligible: old.isGiftEligible || item.isGiftEligible,
              isTuHistory: old.isTuHistory || item.isTuHistory,
              isRu24: old.isRu24 || item.isRu24,
              isManuallySent: old.isManuallySent || item.isManuallySent,
              isBlocked: old.isBlocked || item.isBlocked,
            });
          } else {
            nextMap.set(item.id, item);
          }
        }
        return Array.from(nextMap.values());
      });
    } catch {
      // non-fatal filter sync
    } finally {
      setFilterLoading(false);
    }
  };

  const handleLogin = async (email: string, password: string) => {
    setLoginLoading(true);
    setLoginError(null);
    try {
      const result = await loginToHelperApp(email, password);
      const profiles = normalizeProfiles(result.authData);
      setSessionToken(result.sessionToken);
      setConnectedEmail(result.email);
      setLiveProfiles(profiles);
      setAuthMode('live');
      setActiveTab('chats');
      setSelectedConversationId(null);
      await loadLiveWorkspace(result.sessionToken, profiles, false);
    } catch (err) {
      setLoginError(
        err instanceof Error ? err.message : 'Unable to sign in to helper-app.com.'
      );
    } finally {
      setLoginLoading(false);
    }
  };

  const handleUseDemo = () => {
    setAuthMode('demo');
    setLoginError(null);
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
      setSelectedConversationId(demoConversations[0]?.id ?? null);
    } else {
      setSelectedConversationId(null);
    }
  };

  const handleSignOut = async () => {
    if (sessionToken) {
      await logoutFromHelperApp(sessionToken);
    }
    setSessionToken(null);
    setConnectedEmail(null);
    setLiveProfiles([]);
    setLiveConversations([]);
    setLiveMedia([]);
    setLiveShifts([]);
    setConversationsCursor(null);
    setSelectedConversationId(null);
    cancelPendingAutoPilot('Signed out');
    setAutoPilotConfig((prev) => ({...prev, enabled: false}));
    setAutoPilotError(null);
    setAutoPilotDrafts({});
    setFollowUpMeta({});
    setReportAiSummaries({});
    escalatedConvIdsRef.current.clear();
    processedIncomingRef.current.clear();
    followUpTrackRef.current.clear();
    autoPilotCooldownRef.current.clear();
    repliedTasksGraceRef.current.clear();
    localStorage.removeItem(STORAGE_AUTOPILOT_FUP_TRACK);
    setReportOpen(false);
    setSearchCandidates([]);
    setSearchError(null);
    setRequestedRuKeys(new Set());
    setAuthMode('login');
  };

  if (authMode === 'login') {
    return (
      <>
        <OfflineIndicator />
        <LoginScreen
          onLogin={handleLogin}
          onUseDemo={handleUseDemo}
          isLoading={loginLoading}
          errorMessage={loginError}
        />
      </>
    );
  }

  const rawProfiles = authMode === 'live' ? liveProfiles : INITIAL_PROFILES;
  const activeProfiles = rawProfiles.map((p) => {
    const ov = personaOverrides[p.id];
    return ov ? {...p, ...ov} : p;
  });
  const activeConversations = authMode === 'live' ? liveConversations : demoConversations;
  const activeMedia = authMode === 'live' ? liveMedia : INITIAL_MEDIA;
  const activeShifts = authMode === 'live' ? liveShifts : INITIAL_SHIFTS;

  const totalUnread = activeConversations.reduce((sum, c) => sum + c.unreadCount, 0);

  const handleRefreshProfile = async (id: string) => {
    if (authMode !== 'live' || !sessionToken) return;
    const targetConv = liveConversations.find((c) => c.id === id);
    const {tuId, ruId} = parsePairFromConversation(targetConv, id);
    if (!tuId || !ruId) return;

    setProfileLoading(true);
    try {
      const [details, commInfo] = await Promise.all([
        fetchRuDetails(sessionToken, tuId, ruId, targetConv?.clientName || ''),
        fetchCommunicationInfo(sessionToken, tuId, ruId),
      ]);
      setLiveConversations((prev) =>
        prev.map((c) =>
          c.id === id
            ? {
                ...c,
                clientAvatar: details?.avatarUrl ?? c.clientAvatar,
                isOnline: details?.online ?? commInfo?.isOnline ?? c.isOnline,
                chatLimitsLeft: commInfo?.chatLimitsLeft ?? c.chatLimitsLeft,
                mailLimitsLeft: commInfo?.mailLimitsLeft ?? c.mailLimitsLeft,
                isBookmarked: commInfo?.isBookmarked ?? c.isBookmarked,
                totalSpent: commInfo?.totalSpent ?? c.totalSpent,
                profileDetails: details ?? c.profileDetails,
              }
            : c
        )
      );
    } catch {
      // non-fatal
    } finally {
      setProfileLoading(false);
    }
  };

  const handleSelectConversation = async (id: string | null) => {
    setSelectedConversationId(id);
    if (!id) return;

    if (authMode === 'demo') {
      setDemoConversations((prev) =>
        prev.map((c) => (c.id === id ? {...c, unreadCount: 0} : c))
      );
      return;
    }

    if (authMode === 'live' && sessionToken) {
      const targetConv = liveConversations.find((c) => c.id === id);
      const {tuId, ruId, channel} = parsePairFromConversation(targetConv, id);
      if (!tuId || !ruId) return;
      setProfileLoading(true);
      try {
        const [msgs, details, commInfo] = await Promise.all([
          fetchLiveMessages(sessionToken, tuId, ruId, channel),
          fetchRuDetails(sessionToken, tuId, ruId, targetConv?.clientName || ''),
          fetchCommunicationInfo(sessionToken, tuId, ruId),
        ]);
        const prevLast = targetConv?.messages[targetConv.messages.length - 1];
        const nextLast = msgs[msgs.length - 1];
        const ruRespondedNow =
          nextLast?.sender === 'client' &&
          (prevLast?.id !== nextLast.id || prevLast?.sender !== 'client');
        setLiveConversations((prev) =>
          prev.map((c) =>
            c.id === id
              ? {
                  ...c,
                  unreadCount: 0,
                  clientAvatar: details?.avatarUrl ?? c.clientAvatar,
                  isOnline: details?.online ?? commInfo?.isOnline ?? c.isOnline,
                  chatLimitsLeft:
                    commInfo?.chatLimitsLeft ??
                    (ruRespondedNow ? CHAT_CYCLE_MAX_LIMIT : c.chatLimitsLeft),
                  mailLimitsLeft:
                    commInfo?.mailLimitsLeft ??
                    (ruRespondedNow ? MAIL_CYCLE_MAX_LIMIT : c.mailLimitsLeft),
                  isBookmarked: commInfo?.isBookmarked ?? c.isBookmarked,
                  totalSpent: commInfo?.totalSpent ?? c.totalSpent,
                  note: commInfo?.note && !c.note ? commInfo.note : c.note,
                  profileDetails: details ?? c.profileDetails,
                  messages: msgs.length > 0 ? msgs : c.messages,
                }
              : c
          )
        );
        const lastMsg = msgs[msgs.length - 1];
        if (lastMsg && channel === 'chat') {
          void rpcCallOne(sessionToken, 'v1/communication/read', {
            tuId: /^\d+$/.test(tuId) ? Number(tuId) : tuId,
            ruId: /^\d+$/.test(ruId) ? Number(ruId) : ruId,
            upToMessageId: lastMsg.id,
          }).catch(() => undefined);
        }
      } catch (err) {
        setSyncError(err instanceof Error ? err.message : 'Unable to load messages.');
      } finally {
        setProfileLoading(false);
      }
    }
  };

  const handleSendMessage = async (
    conversationId: string,
    text: string,
    asset?: MediaAsset,
    source: 'Manual' | 'Auto Pilot' | 'Sending' = 'Manual',
    forceChannel?: 'chat' | 'mail'
  ) => {
    const existingConv =
      authMode === 'demo'
        ? demoConversations.find((c) => c.id === conversationId)
        : liveConversations.find((c) => c.id === conversationId);
    const {channel: parsedChannel} = parsePairFromConversation(existingConv, conversationId);
    const targetChannel = forceChannel ?? parsedChannel;
    if (!MAIL_SENDING_ENABLED && targetChannel === 'mail') {
      setSyncError('Mail sending is temporarily disabled.');
      return;
    }

    const now = new Date();
    const timestamp = now.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    const newMessage = {
      id: `msg-${Date.now()}`,
      sender: 'operator' as const,
      text,
      timestamp,
      timestampMs: now.getTime(),
      media: asset
        ? {
            type: (asset.type === 'audio' ? 'audio' : 'photo') as 'audio' | 'photo',
            title: asset.title,
            url: asset.url,
            price: asset.price,
          }
        : undefined,
    };

    if (text.trim() || asset) {
      setFollowUpMeta((prev) => ({
        ...prev,
        [conversationId]: {
          source,
          followedUpAt: timestamp,
          followedUpAtMs: now.getTime(),
          lastReply: text.trim() || (asset ? `[Media] ${asset.title}` : ''),
        },
      }));

      const sendChannel = forceChannel ?? existingConv?.channel ?? 'chat';
      if (sendChannel !== 'mail' && source !== 'Auto Pilot') {
        const realPrevMsgs = (existingConv?.messages ?? []).filter((m) => isRealChatText(m.text));
        let lastClientMsgId = 'none';
        for (let i = realPrevMsgs.length - 1; i >= 0; i--) {
          if (realPrevMsgs[i].sender === 'client') {
            lastClientMsgId = realPrevMsgs[i].id;
            break;
          }
        }
        const prevLastMsg = realPrevMsgs[realPrevMsgs.length - 1];
        const prevTrack = followUpTrackRef.current.get(conversationId);
        const sameClient = Boolean(prevTrack && prevTrack.lastClientMsgId === lastClientMsgId);
        const nextCount =
          prevLastMsg?.sender === 'operator'
            ? (sameClient ? prevTrack!.count : 0) + 1
            : 0;
        followUpTrackRef.current.set(conversationId, {
          count: nextCount,
          lastFollowUpAtMs: now.getTime(),
          lastClientMsgId,
        });
        saveFollowUpTrack();
      }
    }

    const sentTaskId = existingConv?.taskId;
    const previewSignature = getConvPreviewSignature(existingConv);
    repliedTasksGraceRef.current.set(conversationId, {
      until: Date.now() + 90_000,
      taskId: sentTaskId,
      previewSignature,
    });

    if (authMode === 'demo') {
      setDemoConversations((prev) =>
        prev.map((c) =>
          c.id === conversationId
            ? {
                ...c,
                unreadCount: 0,
                isIncomingTask: false,
                taskTimer: undefined,
                taskExpiresAt: undefined,
                chatLimitsLeft:
                  c.channel !== 'mail' && typeof c.chatLimitsLeft === 'number' && c.chatLimitsLeft > 0
                    ? c.chatLimitsLeft - 1
                    : c.chatLimitsLeft,
                mailLimitsLeft:
                  c.channel === 'mail' && typeof c.mailLimitsLeft === 'number' && c.mailLimitsLeft > 0
                    ? c.mailLimitsLeft - 1
                    : c.mailLimitsLeft,
                lastMessageTime: 'Just now',
                lastMessageAtMs: now.getTime(),
                messages: [...c.messages, newMessage],
              }
            : c
        )
      );
      return;
    }

    if (authMode === 'live' && sessionToken) {
      const targetConv = liveConversations.find((c) => c.id === conversationId);
      const {tuId, ruId, channel: parsedLiveChannel, taskId} = parsePairFromConversation(
        targetConv,
        conversationId
      );
      const channel = forceChannel ?? parsedLiveChannel;
      if (taskId && !forceChannel) {
        repliedTasksGraceRef.current.set(taskId, {
          until: Date.now() + 90_000,
          taskId,
          previewSignature,
        });
      }

      setLiveConversations((prev) =>
        prev.map((c) =>
          c.id === conversationId
            ? {
                ...c,
                unreadCount: 0,
                isIncomingTask: false,
                taskTimer: undefined,
                taskExpiresAt: undefined,
                chatLimitsLeft:
                  channel !== 'mail' && typeof c.chatLimitsLeft === 'number' && c.chatLimitsLeft > 0
                    ? c.chatLimitsLeft - 1
                    : c.chatLimitsLeft,
                mailLimitsLeft:
                  channel === 'mail' && typeof c.mailLimitsLeft === 'number' && c.mailLimitsLeft > 0
                    ? c.mailLimitsLeft - 1
                    : c.mailLimitsLeft,
                lastMessageTime: 'Just now',
                lastMessageAtMs: now.getTime(),
                messages: [...c.messages, newMessage],
              }
            : c
        )
      );

      if (tuId && ruId && (text || asset)) {
        try {
          await sendLiveMessage(
            sessionToken,
            tuId,
            ruId,
            text,
            channel,
            forceChannel ? undefined : taskId,
            asset
          );
          const updatedComm = await fetchCommunicationInfo(sessionToken, tuId, ruId);
          if (updatedComm) {
            setLiveConversations((prev) =>
              prev.map((c) =>
                c.id === conversationId
                  ? {
                      ...c,
                      chatLimitsLeft: updatedComm.chatLimitsLeft ?? c.chatLimitsLeft,
                      mailLimitsLeft: updatedComm.mailLimitsLeft ?? c.mailLimitsLeft,
                    }
                  : c
              )
            );
          }
        } catch (err) {
          setSyncError(err instanceof Error ? err.message : 'Failed to send message.');
        }
      }
    }
  };

  const handleSyncMedia = async (tuId?: string) => {
    if (authMode !== 'live' || !sessionToken) return;
    setMediaLoading(true);
    try {
      if (tuId) {
        const fetched = await fetchLiveMedia(sessionToken, tuId);
        setLiveMedia((prev) => {
          const others = prev.filter((m) => m.profileId !== tuId);
          return [...fetched, ...others];
        });
      } else {
        const tuIds = liveProfiles.map((p) => p.id);
        const fetchedAll = await fetchAllLiveMedia(sessionToken, tuIds);
        setLiveMedia(fetchedAll);
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Unable to fetch TU media files.');
    } finally {
      setMediaLoading(false);
    }
  };

  const handleSyncTuProfiles = async () => {
    if (authMode !== 'live' || !sessionToken || liveProfiles.length === 0) return;
    setTuSyncLoading(true);
    setSyncError(null);
    try {
      const hydrated = await hydrateTuProfilesFromSite(sessionToken, liveProfiles);
      setLiveProfiles(hydrated);
      pruneEmptyPersonaOverrides();
    } catch (err) {
      setSyncError(
        err instanceof Error ? err.message : 'Unable to fetch TU profiles from helper-app.com.'
      );
    } finally {
      setTuSyncLoading(false);
    }
  };

  const handleSendMailBundle = async (
    conversationId: string,
    mailBody: string,
    attachments: MediaAsset[],
    chatNotice?: string,
    subject?: string
  ) => {
    if (!MAIL_SENDING_ENABLED) {
      setSyncError('Mail sending is temporarily disabled.');
      throw new Error('Mail sending is temporarily disabled.');
    }
    const cleanMail = mailBody.trim();
    if (!cleanMail) return;

    const now = new Date();
    const timestamp = now.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    const firstAsset = attachments[0];
    const mailMessage = {
      id: `mail-${Date.now()}`,
      sender: 'operator' as const,
      text: `[Mail · ${attachments.length} media attached]\n${cleanMail}`,
      timestamp,
      media: firstAsset
        ? {
            type: (firstAsset.type === 'audio' ? 'audio' : 'photo') as 'audio' | 'photo',
            title:
              attachments.length > 1
                ? `${firstAsset.title} (+${attachments.length - 1} more)`
                : firstAsset.title,
            url: firstAsset.url,
            price: firstAsset.price,
          }
        : undefined,
    };

    if (authMode === 'demo') {
      setFollowUpMeta((prev) => ({
        ...prev,
        [conversationId]: {
          source: 'Manual',
          followedUpAt: timestamp,
          followedUpAtMs: now.getTime(),
          lastReply: `[Mail] ${cleanMail.slice(0, 140)}`,
        },
      }));
      setDemoConversations((prev) =>
        prev.map((c) =>
          c.id === conversationId
            ? {
                ...c,
                unreadCount: 0,
                isIncomingTask: c.channel === 'mail' ? false : c.isIncomingTask,
                taskTimer: c.channel === 'mail' ? undefined : c.taskTimer,
                taskExpiresAt: c.channel === 'mail' ? undefined : c.taskExpiresAt,
                mailLimitsLeft:
                  typeof c.mailLimitsLeft === 'number' && c.mailLimitsLeft > 0
                    ? c.mailLimitsLeft - 1
                    : c.mailLimitsLeft,
                lastMessageTime: 'Just now',
                messages: [...c.messages, mailMessage],
              }
            : c
        )
      );
      if (chatNotice?.trim()) {
        await handleSendMessage(conversationId, chatNotice.trim(), undefined, 'Manual', 'chat');
      }
      return;
    }

    if (authMode === 'live' && sessionToken) {
      const targetConv = liveConversations.find((c) => c.id === conversationId);
      const {tuId, ruId, taskId} = parsePairFromConversation(targetConv, conversationId);

      if (!tuId || !ruId) {
        throw new Error('Missing TU or RU identifier for mail delivery.');
      }

      try {
        await sendLiveMessage(
          sessionToken,
          tuId,
          ruId,
          cleanMail,
          'mail',
          targetConv?.channel === 'mail' ? taskId : undefined,
          attachments[0],
          attachments.slice(1),
          subject
        );

        setFollowUpMeta((prev) => ({
          ...prev,
          [conversationId]: {
            source: 'Manual',
            followedUpAt: timestamp,
            followedUpAtMs: now.getTime(),
            lastReply: `[Mail] ${cleanMail.slice(0, 140)}`,
          },
        }));

        const updatedComm = await fetchCommunicationInfo(sessionToken, tuId, ruId).catch(() => null);

        setLiveConversations((prev) =>
          prev.map((c) =>
            c.id === conversationId
              ? {
                  ...c,
                  unreadCount: 0,
                  isIncomingTask: c.channel === 'mail' ? false : c.isIncomingTask,
                  taskTimer: c.channel === 'mail' ? undefined : c.taskTimer,
                  taskExpiresAt: c.channel === 'mail' ? undefined : c.taskExpiresAt,
                  chatLimitsLeft: updatedComm?.chatLimitsLeft ?? c.chatLimitsLeft,
                  mailLimitsLeft:
                    updatedComm?.mailLimitsLeft ??
                    (typeof c.mailLimitsLeft === 'number' && c.mailLimitsLeft > 0
                      ? c.mailLimitsLeft - 1
                      : c.mailLimitsLeft),
                  lastMessageTime: 'Just now',
                  messages: [...c.messages, mailMessage],
                }
              : c
          )
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to send mail.';
        setSyncError(msg);
        throw err instanceof Error ? err : new Error(msg);
      }

      if (chatNotice?.trim() && targetConv?.chatLimitsLeft !== 0) {
        await handleSendMessage(conversationId, chatNotice.trim(), undefined, 'Manual', 'chat');
      }
    }
  };

  const handleToggleBookmark = async (conversationId: string) => {
    const target = activeConversations.find((c) => c.id === conversationId);
    const nextSaved = target ? !target.isBookmarked : true;

    if (authMode === 'demo') {
      setDemoConversations((prev) =>
        prev.map((c) => (c.id === conversationId ? {...c, isBookmarked: nextSaved} : c))
      );
      return;
    }

    setLiveConversations((prev) =>
      prev.map((c) => (c.id === conversationId ? {...c, isBookmarked: nextSaved} : c))
    );

    if (sessionToken) {
      const {tuId, ruId} = parsePairFromConversation(target, conversationId);
      if (tuId && ruId) {
        void rpcCallOne(
          sessionToken,
          nextSaved ? 'v1/communication/save' : 'v1/communication/unsave',
          {
            tuId: /^\d+$/.test(tuId) ? Number(tuId) : tuId,
            ruId: /^\d+$/.test(ruId) ? Number(ruId) : ruId,
          }
        ).catch(() => undefined);
      }
    }
  };

  const handleUpdateNote = (conversationId: string, note: string) => {
    if (authMode === 'demo') {
      setDemoConversations((prev) =>
        prev.map((c) => (c.id === conversationId ? {...c, note} : c))
      );
    } else {
      setLiveConversations((prev) =>
        prev.map((c) => (c.id === conversationId ? {...c, note} : c))
      );
    }
  };

  const handleToggleCampaign = (id: string) => {
    setCampaigns((prev) =>
      prev.map((camp) => {
        if (camp.id !== id) return camp;
        const nextActive = !camp.active;
        if (nextActive) {
          const secs = camp.countdownSeconds ?? 244;
          setCampaignNextRunAt((r) => ({...r, [id]: Date.now() + secs * 1000}));
        }
        return {...camp, active: nextActive};
      })
    );
  };

  const handleToggleAllCampaigns = (active: boolean) => {
    const now = Date.now();
    setCampaigns((prev) => prev.map((camp) => ({...camp, active})));
    if (active) {
      setCampaignNextRunAt((prev) => {
        const next = {...prev};
        for (const c of campaigns) {
          if (!next[c.id] || next[c.id] <= now) {
            next[c.id] = now + (c.countdownSeconds ?? 244) * 1000;
          }
        }
        return next;
      });
    }
  };

  const handleDeleteCampaign = (id: string) => {
    setCampaigns((prev) => prev.filter((camp) => camp.id !== id));
    setCampaignNextRunAt((prev) => {
      if (!prev[id]) return prev;
      const next = {...prev};
      delete next[id];
      return next;
    });
  };

  const handleStartAllIcebreakers = () => {
    const now = Date.now();
    setCampaigns((prev) => {
      const updated = prev.map((c) => ({...c, active: true}));
      const coveredProfiles = new Set(updated.map((c) => c.profileId));
      const additions: SendingCampaign[] = [];
      activeProfiles.forEach((p, idx) => {
        if (!coveredProfiles.has(p.id)) {
          additions.push({
            id: `camp-ice-${p.id}-${now + idx}`,
            title: `Icebreaker · ${p.name.split(' ')[0]}`,
            profileId: p.id,
            profileName: p.name,
            audience: 'Icebreaker',
            sendingType: 'Icebreaker',
            messageAmount: 'random',
            scheduleLabel: '04:04',
            countdownSeconds: 244,
            tag: 'TT',
            active: true,
            sentCount: 0,
            replyRate: 0,
            previewText: `Hey {name}, glad we matched! What's a side of your day most people don't get to see? 😊`,
            slots: [
              {
                text: `Hey {name}, glad we matched! What's a side of your day most people don't get to see? 😊`,
              },
              {
                text: `quick playful question {name}—are u more of a morning coffee or midnight chat person? 😉`,
              },
            ],
          });
        }
      });
      return [...additions, ...updated];
    });
    setCampaignNextRunAt((prev) => {
      const next = {...prev};
      for (const c of campaigns) {
        if (!next[c.id] || next[c.id] <= now) {
          next[c.id] = now + (c.countdownSeconds ?? 244) * 1000;
        }
      }
      return next;
    });
  };

  const handleAddCampaign = (
    campaign: Omit<SendingCampaign, 'id' | 'sentCount' | 'replyRate'>
  ) => {
    const id = `camp-${Date.now()}`;
    const delaySec = campaign.countdownSeconds ?? 244;
    setCampaigns((prev) => [
      {
        ...campaign,
        id,
        sentCount: 0,
        replyRate: 0,
      },
      ...prev,
    ]);
    if (campaign.active) {
      setCampaignNextRunAt((prev) => ({...prev, [id]: Date.now() + delaySec * 1000}));
    }
  };

  const handleSendAssetFromGallery = (conversationId: string, asset: MediaAsset) => {
    void handleSendMessage(conversationId, `Sent from vault: ${asset.title}`, asset);
    setSelectedConversationId(conversationId);
    setActiveTab('chats');
  };

  const handleSearchProfiles = async (opts: {
    tuId: string;
    onlineOnly: boolean;
    ageFrom?: number;
    ageTo?: number;
    query?: string;
  }) => {
    setSearchLoading(true);
    setSearchError(null);
    try {
      if (authMode === 'demo') {
        const extraDemoProfiles: SearchProfileCandidate[] = [
          {
            id: `search_${opts.tuId}_demo-online-1`,
            tuId: opts.tuId,
            ruId: 'demo-online-1',
            name: 'Daniel Brooks',
            age: 36,
            city: 'Seattle',
            country: 'United States',
            occupation: 'Sound designer',
            hobbies: ['espresso', 'indie concerts', 'hiking', 'vinyl'],
            about: 'Always chasing good rainy-day coffee spots and late night playlists.',
            isOnline: true,
            chatLimitsLeft: 5,
            hasExistingChat: false,
          },
          {
            id: `search_${opts.tuId}_demo-online-blank`,
            tuId: opts.tuId,
            ruId: 'demo-online-blank',
            name: 'Lucas',
            age: 31,
            isOnline: true,
            chatLimitsLeft: 5,
            hasExistingChat: false,
          },
        ];
        const fromDemoConvs: SearchProfileCandidate[] = demoConversations
          .filter((c) => c.profileId === opts.tuId)
          .map((c) => ({
            id: `search_${opts.tuId}_${c.profileDetails?.ruId || c.id}`,
            tuId: opts.tuId,
            ruId: c.profileDetails?.ruId || c.id,
            name: c.clientName,
            age: c.profileDetails?.age,
            avatarUrl: c.clientAvatar,
            city: c.profileDetails?.city,
            country: c.profileDetails?.country,
            about: c.profileDetails?.about,
            occupation: c.profileDetails?.occupation,
            hobbies: c.profileDetails?.hobbies,
            goals: c.profileDetails?.goals,
            isOnline: c.isOnline,
            chatLimitsLeft: c.chatLimitsLeft,
            hasExistingChat: c.messages.length > 0,
            existingConversationId: c.id,
          }));
        const combined = [...extraDemoProfiles, ...fromDemoConvs].map((c) => ({
          ...c,
          alreadyRequested: requestedRuKeys.has(`${c.tuId}_${c.ruId}`),
        }));
        setSearchCandidates(combined);
        return;
      }

      if (authMode === 'live' && sessionToken) {
        const results = await fetchSearchProfiles(sessionToken, opts.tuId, {
          onlineOnly: opts.onlineOnly,
          ageFrom: opts.ageFrom,
          ageTo: opts.ageTo,
          query: opts.query,
          existingConversations: liveConversations,
        });
        setSearchCandidates(
          results.map((c) => ({
            ...c,
            alreadyRequested: requestedRuKeys.has(`${c.tuId}_${c.ruId}`),
          }))
        );
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Unable to fetch search profiles.');
    } finally {
      setSearchLoading(false);
    }
  };

  const handleSendChatRequest = async (candidate: SearchProfileCandidate, text: string) => {
    const cleanText = text.trim();
    if (!cleanText) return;
    const now = new Date();
    const timestamp = now.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const convId = candidate.existingConversationId || `chat_${candidate.tuId}_${candidate.ruId}`;
    const newMsg = {
      id: `req-${Date.now()}`,
      sender: 'operator' as const,
      text: cleanText,
      timestamp,
    };

    if (authMode === 'live' && sessionToken) {
      await sendChatRequest(sessionToken, candidate.tuId, candidate.ruId, cleanText);
    }

    const pairKey = `${candidate.tuId}_${candidate.ruId}`;
    setRequestedRuKeys((prev) => new Set(prev).add(pairKey));
    setSearchCandidates((prev) =>
      prev.map((c) =>
        c.tuId === candidate.tuId && c.ruId === candidate.ruId
          ? {
              ...c,
              alreadyRequested: true,
              hasExistingChat: true,
              existingConversationId: convId,
              chatLimitsLeft:
                typeof c.chatLimitsLeft === 'number' && c.chatLimitsLeft > 0
                  ? c.chatLimitsLeft - 1
                  : c.chatLimitsLeft,
            }
          : c
      )
    );

    setFollowUpMeta((prev) => ({
      ...prev,
      [convId]: {
        source: 'Manual',
        followedUpAt: timestamp,
        followedUpAtMs: now.getTime(),
        lastReply: cleanText,
      },
    }));

    const buildNewConversation = (): Conversation => ({
      id: convId,
      profileId: candidate.tuId,
      tuId: candidate.tuId,
      ruId: candidate.ruId,
      channel: 'chat',
      chatLimitsLeft:
        typeof candidate.chatLimitsLeft === 'number' && candidate.chatLimitsLeft > 0
          ? candidate.chatLimitsLeft - 1
          : candidate.chatLimitsLeft,
      clientName: candidate.name,
      clientHandle: `id_${candidate.ruId}`,
      clientAvatar: candidate.avatarUrl,
      clientTier: 'Search Request',
      isOnline: candidate.isOnline,
      isBookmarked: false,
      unreadCount: 0,
      lastMessageTime: 'Just now',
      lastMessageAtMs: now.getTime(),
      totalSpent: 0,
      note: '',
      profileDetails: {
        ruId: candidate.ruId,
        name: candidate.name,
        age: candidate.age,
        avatarUrl: candidate.avatarUrl,
        online: candidate.isOnline,
        city: candidate.city,
        country: candidate.country,
        occupation: candidate.occupation,
        hobbies: candidate.hobbies,
        goals: candidate.goals,
        about: candidate.about,
        platform: candidate.platform,
      },
      messages: [newMsg],
    });

    const updateList = (prev: Conversation[]) => {
      const exists = prev.some((c) => c.id === convId);
      if (exists) {
        return prev.map((c) =>
          c.id === convId
            ? {
                ...c,
                lastMessageTime: 'Just now',
                lastMessageAtMs: now.getTime(),
                messages: [...c.messages, newMsg],
              }
            : c
        );
      }
      return [buildNewConversation(), ...prev];
    };

    if (authMode === 'demo') {
      setDemoConversations(updateList);
    } else {
      setLiveConversations(updateList);
    }
  };

  const handleResetWorkspace = () => {
    setDemoConversations(INITIAL_CONVERSATIONS);
    setCampaigns(INITIAL_CAMPAIGNS);
    setAutoPilotLogs([]);
    setAutoPilotDrafts({});
    setFollowUpMeta({});
    setReportAiSummaries({});
    followUpTrackRef.current.clear();
    repliedTasksGraceRef.current.clear();
    localStorage.removeItem(STORAGE_CONVERSATIONS);
    localStorage.removeItem(STORAGE_CAMPAIGNS);
    localStorage.removeItem(STORAGE_FOLLOWUP_META);
    localStorage.removeItem(STORAGE_AUTOPILOT_FUP_TRACK);
  };

  autoPilotStepRef.current = async (manualTrigger = false) => {
    if (autoPilotRunningRef.current || pendingSendTimerRef.current !== null) return;
    autoPilotRunningRef.current = true;
    setAutoPilotBusy(true);
    try {
      const now = Date.now();
      const getLastClientMsgId = (msgs: Conversation['messages']) => {
        for (let i = msgs.length - 1; i >= 0; i--) {
          if (msgs[i].sender === 'client') return msgs[i].id;
        }
        return 'none';
      };
      const countTrailingOperators = (msgs: Conversation['messages']) => {
        let count = 0;
        for (let i = msgs.length - 1; i >= 0; i--) {
          if (msgs[i].sender === 'operator') count += 1;
          else break;
        }
        return count;
      };
      const getFollowUpState = (
        conv: Conversation,
        msgs: Conversation['messages'] = conv.messages
      ) => {
        const clientMsgId = getLastClientMsgId(msgs);
        const stored = followUpTrackRef.current.get(conv.id);
        const sameClientMsg = Boolean(stored && stored.lastClientMsgId === clientMsgId);
        const baseCount = sameClientMsg ? stored!.count : 0;
        const trailingOps = countTrailingOperators(msgs);
        const inferredFromHistory = Math.max(0, trailingOps - 1);
        const effectiveCount = Math.max(baseCount, inferredFromHistory);
        const lastMsg = msgs[msgs.length - 1];
        const lastSentMs = Math.max(
          sameClientMsg ? stored!.lastFollowUpAtMs : 0,
          followUpMeta[conv.id]?.followedUpAtMs ?? 0,
          lastMsg?.sender === 'operator' ? (conv.lastMessageAtMs ?? 0) : 0
        );
        return {
          clientMsgId,
          effectiveCount,
          lastSentMs,
          trailingOps,
        };
      };

      const eligible = activeConversations.filter((conv) => {
        if (conv.isBlocked) return false;
        const subLower = (conv.taskSubType || '').toLowerCase();
        const labelLower = (conv.incomingLabel || '').toLowerCase();
        if (
          conv.channel === 'mail' ||
          subLower.includes('mail') ||
          subLower.includes('letter') ||
          labelLower.includes('mail')
        ) {
          return false;
        }
        if (autoPilotConfig.profileId !== 'all' && conv.profileId !== autoPilotConfig.profileId) {
          return false;
        }
        const accCfg = getAccountAutoPilotSettings(autoPilotConfig, conv.profileId);
        if (!manualTrigger && !accCfg.enabled) {
          return false;
        }
        if (conv.chatLimitsLeft === 0) return false;

        if (isTaskInGrace(conv, now)) return false;

        const {clientMsgId, effectiveCount, lastSentMs} = getFollowUpState(conv);
        if (escalatedConvIdsRef.current.get(conv.id) === clientMsgId) {
          return false;
        }
        const taskKey = conv.isIncomingTask ? conv.taskId || 'incoming' : '';
        if (!manualTrigger && conv.isIncomingTask) {
          const eventSig = `${conv.id}:${clientMsgId}:${taskKey}`;
          if (processedIncomingRef.current.has(eventSig)) {
            return false;
          }
        }
        const cooled = autoPilotCooldownRef.current.get(conv.id);
        if (
          cooled &&
          cooled.until > now &&
          cooled.lastClientMsgId === clientMsgId &&
          cooled.lastTaskId === taskKey
        ) {
          return false;
        }

        const lastMsg = conv.messages[conv.messages.length - 1];
        const followUpCap = Math.max(
          1,
          Math.min(CHAT_CYCLE_MAX_LIMIT, autoPilotConfig.maxNoReplyFollowUps ?? MAX_NO_REPLY_FOLLOWUPS)
        );
        if (!conv.isIncomingTask) {
          if (autoPilotConfig.followUpOffline === false && !conv.isOnline) {
            return false;
          }
          // Stop Auto-Pilot auto-sending after configured cap (3..10) until RU replies and resets to 10
          if (effectiveCount >= followUpCap) {
            return false;
          }
          // Wait 20 minutes between follow-ups if the last message was already from operator
          if (lastMsg?.sender === 'operator' && lastSentMs > 0 && now - lastSentMs < FOLLOWUP_WAIT_MS) {
            return false;
          }
        }

        const effectiveDeliveryMode = accCfg.mode ?? autoPilotConfig.mode;
        if (effectiveDeliveryMode === 'auto_draft' && autoPilotDrafts[conv.id]) return false;

        return true;
      });

      let candidate: Conversation | undefined;
      let candidateReason = '';
      let candidatePreset: AiPresetType = 'convo_reply';
      let candidateSubCategory: string | undefined;

      if (autoPilotConfig.replyIncomingTasks) {
        const urgentIncomingTasks = eligible
          .filter(
            (c) => c.isIncomingTask && !(c.taskExpiresAt !== undefined && c.taskExpiresAt <= now)
          )
          .sort((a, b) => {
            const expA = a.taskExpiresAt ?? Number.MAX_SAFE_INTEGER;
            const expB = b.taskExpiresAt ?? Number.MAX_SAFE_INTEGER;
            if (expA !== expB) return expA - expB;
            const createdA = a.taskCreatedAtMs ?? Number.MAX_SAFE_INTEGER;
            const createdB = b.taskCreatedAtMs ?? Number.MAX_SAFE_INTEGER;
            return createdA - createdB;
          });
        candidate = urgentIncomingTasks[0];
        if (candidate) {
          const isNl = Boolean(candidate.isNewLimit || candidate.incomingLabel === 'New limits');
          const lbl = (candidate.incomingLabel || '').toLowerCase();
          const subLower = (candidate.taskSubType || '').toLowerCase();
          const previewLower = (candidate.messages[candidate.messages.length - 1]?.text || '').toLowerCase();

          if (isNl) {
            candidatePreset = 'provo_nudge';
            candidateSubCategory = 'teasing';
            candidateReason = 'New limits Task';
          } else if (
            lbl.includes('wink') ||
            lbl.includes('like') ||
            subLower.includes('wink') ||
            subLower.includes('like') ||
            previewLower.includes('wink') ||
            previewLower.includes('liked')
          ) {
            candidatePreset = 'wink_like';
            candidateSubCategory = previewLower.includes('post')
              ? 'post_like'
              : previewLower.includes('photo')
              ? 'photo_like'
              : 'wink';
            candidateReason = candidate.incomingLabel || 'Like / Wink';
          } else if (candidate.channel === 'mail') {
            candidatePreset = 'mail';
            candidateReason = 'Mail Task';
          } else {
            candidatePreset = 'convo_reply';
            candidateReason = candidate.incomingLabel || 'Incoming Task';
          }
        }
      }

      if (!candidate && autoPilotConfig.provoNewLimits) {
        candidate = eligible.find((c) => c.isNewLimit || c.incomingLabel === 'New limits');
        if (candidate) {
          const lastMsg = candidate.messages[candidate.messages.length - 1];
          const {effectiveCount} = getFollowUpState(candidate);
          if (lastMsg?.sender === 'operator') {
            candidatePreset = 'follow_up';
            candidateReason = `Follow-Up #${effectiveCount + 1} (New limits Hook)`;
          } else {
            candidatePreset = 'provo_nudge';
            candidateSubCategory = 'teasing';
            candidateReason = 'New limits Provo';
          }
        }
      }

      if (!candidate && autoPilotConfig.premiumVipOldConvo) {
        const followUpCap = Math.max(
          1,
          Math.min(CHAT_CYCLE_MAX_LIMIT, autoPilotConfig.maxNoReplyFollowUps ?? MAX_NO_REPLY_FOLLOWUPS)
        );
        candidate = eligible.find((c) => {
          if (!c.isPremium && !c.isVip) return false;
          const lastMsg = c.messages[c.messages.length - 1];
          const {effectiveCount} = getFollowUpState(c);
          return Boolean(
            c.isUnanswered ||
              c.unreadCount > 0 ||
              lastMsg?.sender === 'client' ||
              c.messages.length === 0 ||
              (lastMsg?.sender === 'operator' && effectiveCount < followUpCap)
          );
        });
        if (candidate) {
          const lastMsg = candidate.messages[candidate.messages.length - 1];
          const {effectiveCount} = getFollowUpState(candidate);
          if (lastMsg?.sender === 'operator') {
            candidatePreset = 'follow_up';
            candidateReason = `${candidate.isPremium ? 'Premium' : 'VIP'} Follow-Up #${effectiveCount + 1}`;
          } else {
            candidatePreset = 'convo_reply';
            candidateReason = candidate.isPremium ? 'Premium Old Convo' : 'VIP Old Convo';
          }
        }
      }

      if (!candidate && autoPilotConfig.nudgeUnanswered) {
        const followUpCap = Math.max(
          1,
          Math.min(CHAT_CYCLE_MAX_LIMIT, autoPilotConfig.maxNoReplyFollowUps ?? MAX_NO_REPLY_FOLLOWUPS)
        );
        candidate = eligible.find((c) => {
          const lastMsg = c.messages[c.messages.length - 1];
          const {effectiveCount} = getFollowUpState(c);
          return Boolean(
            c.isUnanswered ||
              c.unreadCount > 0 ||
              lastMsg?.sender === 'client' ||
              (lastMsg?.sender === 'operator' && effectiveCount < followUpCap)
          );
        });
        if (candidate) {
          const lastMsg = candidate.messages[candidate.messages.length - 1];
          const {effectiveCount} = getFollowUpState(candidate);
          if (lastMsg?.sender === 'operator') {
            candidatePreset = 'follow_up';
            candidateReason = `Follow-Up #${effectiveCount + 1} (20m Hook)`;
          } else {
            candidatePreset = lastMsg?.sender === 'client' ? 'convo_reply' : 'icebreaker';
            candidateReason = 'Unanswered Nudge';
          }
        }
      }

      if (!candidate) {
        setAutoPilotStatus('Waiting for matching tasks or 20m follow-ups...');
        return;
      }

      const isProactiveFollowUp = !candidate.isIncomingTask;
      if (isProactiveFollowUp && !manualTrigger) {
        const minFollowUpGapMs =
          Math.max(60, autoPilotConfig.followUpIntervalSeconds ?? 90) * 1000;
        const elapsedSinceLastFollowUp = now - lastFollowUpSentAtRef.current;
        if (lastFollowUpSentAtRef.current > 0 && elapsedSinceLastFollowUp < minFollowUpGapMs) {
          const waitSec = Math.ceil((minFollowUpGapMs - elapsedSinceLastFollowUp) / 1000);
          setAutoPilotStatus(
            `Follow-up cooldown (${waitSec}s left before next follow-up)`
          );
          return;
        }
      }

      const candidateProfile = activeProfiles.find((p) => p.id === candidate!.profileId);
      const profName = candidateProfile?.name || 'Assigned Profile';
      setAutoPilotStatus(`Analyzing ${candidate.clientName}...`);

      let details = candidate.profileDetails;
      let latestChatLimits = candidate.chatLimitsLeft;
      let latestMailLimits = candidate.mailLimitsLeft;
      let msgs = candidate.messages;

      if (authMode === 'live' && sessionToken) {
        const {tuId, ruId, channel} = parsePairFromConversation(candidate, candidate.id);
        if (tuId && ruId) {
          const [fetchedDetails, commInfo, fetchedMsgs] = await Promise.all([
            details
              ? Promise.resolve(details)
              : fetchRuDetails(sessionToken, tuId, ruId, candidate.clientName).catch(() => null),
            fetchCommunicationInfo(sessionToken, tuId, ruId).catch(() => null),
            fetchLiveMessages(sessionToken, tuId, ruId, channel).catch(() => []),
          ]);
          if (fetchedDetails) details = fetchedDetails;
          if (commInfo) {
            latestChatLimits = commInfo.chatLimitsLeft ?? latestChatLimits;
            latestMailLimits = commInfo.mailLimitsLeft ?? latestMailLimits;
          }
          if (fetchedMsgs.length > 0) {
            msgs = fetchedMsgs;
            setLiveConversations((prev) =>
              prev.map((c) =>
                c.id === candidate!.id
                  ? {
                      ...c,
                      profileDetails: details ?? c.profileDetails,
                      chatLimitsLeft: latestChatLimits ?? c.chatLimitsLeft,
                      mailLimitsLeft: latestMailLimits ?? c.mailLimitsLeft,
                      messages: fetchedMsgs,
                    }
                  : c
              )
            );
          }
        }
      }

      const outOfLimits =
        (candidate.channel !== 'mail' && latestChatLimits === 0) ||
        (candidate.channel === 'mail' && latestMailLimits === 0);

      const timeStr = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });

      const realLastSender = msgs[msgs.length - 1]?.sender;
      const liveFollowState = getFollowUpState(candidate, msgs);
      const liveClientMsgId = liveFollowState.clientMsgId;
      const lastClientMessage = [...msgs].reverse().find((m) => m.sender === 'client');

      // Security & Safety Escalation Check before generating/auto-sending
      if (lastClientMessage?.text) {
        const escalation = detectEscalationForHumanReview(lastClientMessage.text);
        if (escalation.needsHumanReview) {
          escalatedConvIdsRef.current.set(candidate.id, liveClientMsgId);
          autoPilotCooldownRef.current.set(candidate.id, {
            until: Date.now() + 24 * 60 * 60_000,
            lastClientMsgId: liveClientMsgId,
            lastTaskId: candidate.isIncomingTask ? candidate.taskId || 'incoming' : '',
          });
          const reasonLabel = escalation.reasons.join(', ');
          setAutoPilotError(
            `Human review required for ${candidate.clientName} (${profName.split(' ')[0]}): ${reasonLabel}`
          );
          setAutoPilotLogs((prev) => [
            {
              id: `ap-${Date.now()}`,
              conversationId: candidate!.id,
              profileId: candidate!.profileId,
              clientName: candidate!.clientName,
              profileName: profName,
              reason: candidateReason,
              text: `Escalated for human review (${reasonLabel}) — incoming message: "${lastClientMessage.text.slice(0, 100)}"`,
              timestamp: timeStr,
              status: 'escalated',
            },
            ...prev.slice(0, 39),
          ]);
          setAutoPilotStatus(`Escalated ${candidate.clientName} for human review`);
          return;
        }
      }

      // Guard against responding to already-processed incoming event duplicates
      if (!manualTrigger && candidate.isIncomingTask) {
        const taskSig = `${candidate.id}:${liveClientMsgId}:${candidate.taskId || 'incoming'}`;
        if (processedIncomingRef.current.has(taskSig)) {
          return;
        }
      }

      if (outOfLimits) {
        autoPilotCooldownRef.current.set(candidate.id, {
          until: Date.now() + 90_000,
          lastClientMsgId: liveClientMsgId,
          lastTaskId: candidate.isIncomingTask ? candidate.taskId || 'incoming' : '',
        });
        setAutoPilotLogs((prev) => [
          {
            id: `ap-${Date.now()}`,
            conversationId: candidate!.id,
            profileId: candidate!.profileId,
            clientName: candidate!.clientName,
            profileName: profName,
            reason: candidateReason,
            text: 'Skipped — 0 limits left for this contact.',
            timestamp: timeStr,
            status: 'skipped',
          },
          ...prev.slice(0, 39),
        ]);
        setAutoPilotStatus(`Skipped ${candidate.clientName} (0 limits left)`);
        return;
      }

      if (isProactiveFollowUp && realLastSender === 'operator') {
        if (liveFollowState.effectiveCount >= MAX_NO_REPLY_FOLLOWUPS) {
          followUpTrackRef.current.set(candidate.id, {
            count: MAX_NO_REPLY_FOLLOWUPS,
            lastFollowUpAtMs: Date.now(),
            lastClientMsgId: liveClientMsgId,
          });
          saveFollowUpTrack();
          autoPilotCooldownRef.current.set(candidate.id, {
            until: Date.now() + 24 * 60 * 60_000,
            lastClientMsgId: liveClientMsgId,
            lastTaskId: candidate.isIncomingTask ? candidate.taskId || 'incoming' : '',
          });
          setAutoPilotLogs((prev) => [
            {
              id: `ap-${Date.now()}`,
              conversationId: candidate!.id,
              profileId: candidate!.profileId,
              clientName: candidate!.clientName,
              profileName: profName,
              reason: candidateReason,
              text: 'Stopped — already sent 2 follow-ups with no reply from client.',
              timestamp: timeStr,
              status: 'skipped',
            },
            ...prev.slice(0, 39),
          ]);
          setAutoPilotStatus(`Stopped ${candidate.clientName} (2 follow-ups, no reply)`);
          return;
        }

        if (
          liveFollowState.lastSentMs > 0 &&
          Date.now() - liveFollowState.lastSentMs < FOLLOWUP_WAIT_MS
        ) {
          const waitUntil = liveFollowState.lastSentMs + FOLLOWUP_WAIT_MS;
          const remMin = Math.max(1, Math.ceil((waitUntil - Date.now()) / 60_000));
          autoPilotCooldownRef.current.set(candidate.id, {
            until: waitUntil,
            lastClientMsgId: liveClientMsgId,
            lastTaskId: candidate.isIncomingTask ? candidate.taskId || 'incoming' : '',
          });
          setAutoPilotLogs((prev) => [
            {
              id: `ap-${Date.now()}`,
              conversationId: candidate!.id,
              profileId: candidate!.profileId,
              clientName: candidate!.clientName,
              profileName: profName,
              reason: candidateReason,
              text: `Waiting ${remMin}m before next follow-up hook (20-min interval).`,
              timestamp: timeStr,
              status: 'skipped',
            },
            ...prev.slice(0, 39),
          ]);
          setAutoPilotStatus(`Waiting ${remMin}m for ${candidate.clientName}`);
          return;
        }

        candidatePreset = 'follow_up';
        candidateReason = `Follow-Up #${liveFollowState.effectiveCount + 1} (20m Hook)`;
      } else if (
        (candidateReason.includes('Online') || candidateReason.includes('Old Convo')) &&
        msgs.length === 0
      ) {
        candidatePreset = 'provo_nudge';
        candidateSubCategory = 'teasing';
      }

      const accountCfg = getAccountAutoPilotSettings(autoPilotConfig, candidate.profileId);
      const effectiveChatMode: string =
        accountCfg.chatMode && accountCfg.chatMode !== 'auto'
          ? accountCfg.chatMode
          : autoPilotConfig.profileMode;
      const effectiveDeliveryMode = accountCfg.mode ?? autoPilotConfig.mode;

      const recentMsgs = msgs
        .slice(-24)
        .map((m) => `${m.sender === 'operator' ? 'You' : candidate!.clientName}: ${m.text}`)
        .join('\n');

      const moodFocusNote =
        candidatePreset === 'follow_up'
          ? `Non-responsive user follow-up for ${candidate.clientName}: Use previous chat history or target profile details (age, bio, interests, or work) to write 1 light, curious, or teasing line without sounding needy or pushy. Match their language if auto-language is active, keep strictly under 125 chars, and use ZERO emojis.`
          : details?.mood
          ? `Client mood is "${details.mood}". Adapt to the active account's personality, communication style, and selected chat mode (${effectiveChatMode}). Match the sender's language if appropriate, reply naturally to their latest message, keep strictly under 125 chars, end with a light open-ended hook, and use ZERO emojis.`
          : `Adapt strictly to the active account's personality, communication style, preferred language, and selected chat mode (${effectiveChatMode}). Reply naturally to what ${candidate.clientName} said (or use their age, bio, interests, or work if no message yet). Keep strictly under 125 chars, end with a light open-ended hook, and use ZERO emojis.`;

      // Strictly isolate anti-repeat history to THIS conversation + THIS account only (never mix accounts)
      const accountLogs = autoPilotLogs.filter((l) => l.profileId === candidate!.profileId);
      const recentOperatorAvoid = [
        ...msgs.filter((m) => m.sender === 'operator').slice(-6).map((m) => m.text),
        ...accountLogs
          .filter((l) => l.status === 'sent' || l.status === 'drafted')
          .slice(0, 12)
          .map((l) => l.text),
      ].filter((t) => Boolean(t?.trim()));

      const effectiveCharLimit =
        candidatePreset === 'wink_like'
          ? Math.min(115, autoPilotConfig.charLimit)
          : candidatePreset !== 'mail'
          ? Math.min(124, autoPilotConfig.charLimit)
          : undefined;

      const isFormalMode = effectiveChatMode === 'professional' || effectiveChatMode === 'formal';
      const aiRequestPayload = {
        preset: candidatePreset,
        subCategory: candidateSubCategory,
        clientName: candidate.clientName,
        profileSummary: formatRuSummary(details, candidate),
        personaSummary: formatPersonaSummary(candidateProfile, effectiveChatMode),
        lastConversation: recentMsgs,
        extraNote: moodFocusNote,
        useAsianAbbr: isFormalMode ? false : autoPilotConfig.useAsianAbbr,
        humanStyle: isFormalMode
          ? false
          : candidatePreset !== 'mail'
          ? autoPilotConfig.humanStyle
          : false,
        clientStatus: (candidate.isOnline ? 'online' : 'offline') as 'online' | 'offline',
        charLimit: effectiveCharLimit,
        isNewLimit: Boolean(candidate.isNewLimit || candidate.incomingLabel === 'New limits'),
        profileMode: autoPilotConfig.profileMode,
        chatMode: effectiveChatMode,
        accountId: candidate.profileId,
        singleReply: true,
        avoidPhrases: recentOperatorAvoid,
      };

      const maxCharBudget =
        candidate.channel === 'mail'
          ? 1800
          : candidatePreset === 'wink_like'
          ? Math.min(115, autoPilotConfig.charLimit)
          : Math.min(124, autoPilotConfig.charLimit);
      let generated = await generateAiCopy(aiRequestPayload, sessionToken);
      let cleaned = extractSingleAiReply(generated, maxCharBudget);

      if (cleaned && isDuplicateAutoPilotReply(cleaned, msgs, candidate.clientName, accountLogs)) {
        generated = await generateAiCopy(
          {
            ...aiRequestPayload,
            extraNote: `${moodFocusNote} IMPORTANT: Use a totally fresh opening, angle, and wording — DO NOT repeat previous replies.`,
            avoidPhrases: [cleaned, ...recentOperatorAvoid].slice(0, 15),
          },
          sessionToken
        );
        cleaned = extractSingleAiReply(generated, maxCharBudget);
      }

      if (!cleaned || isDuplicateAutoPilotReply(cleaned, msgs, candidate.clientName, accountLogs)) {
        autoPilotCooldownRef.current.set(candidate.id, {
          until: Date.now() + 25_000,
          lastClientMsgId: liveClientMsgId,
          lastTaskId: candidate.isIncomingTask ? candidate.taskId || 'incoming' : '',
        });
        setAutoPilotStatus(
          cleaned
            ? `Skipped near-duplicate draft for ${candidate.clientName}`
            : 'AI returned empty draft — waiting for next cycle'
        );
        return;
      }

      const policyCheck = checkAntiMisleadPolicy(cleaned);
      if (!policyCheck.isClean) {
        autoPilotCooldownRef.current.set(candidate.id, {
          until: Date.now() + 30_000,
          lastClientMsgId: liveClientMsgId,
          lastTaskId: candidate.isIncomingTask ? candidate.taskId || 'incoming' : '',
        });
        setAutoPilotLogs((prev) => [
          {
            id: `ap-${Date.now()}`,
            conversationId: candidate!.id,
            profileId: candidate!.profileId,
            clientName: candidate!.clientName,
            profileName: profName,
            reason: candidateReason,
            text: `Blocked by Anti-Mislead Policy (${policyCheck.reasons.join(', ')})`,
            timestamp: timeStr,
            status: 'skipped',
          },
          ...prev.slice(0, 39),
        ]);
        setAutoPilotStatus(`Blocked mislead draft for ${candidate.clientName}`);
        return;
      }

      if (candidate.isIncomingTask) {
        const taskSig = `${candidate.id}:${liveClientMsgId}:${candidate.taskId || 'incoming'}`;
        processedIncomingRef.current.add(taskSig);
        if (processedIncomingRef.current.size > 500) {
          const firstKey = processedIncomingRef.current.values().next().value;
          if (firstKey) processedIncomingRef.current.delete(firstKey);
        }
        followUpTrackRef.current.set(candidate.id, {
          count: 0,
          lastFollowUpAtMs: Date.now(),
          lastClientMsgId: liveClientMsgId,
        });
        saveFollowUpTrack();

        autoPilotCooldownRef.current.set(candidate.id, {
          until: Date.now() + 90_000,
          lastClientMsgId: liveClientMsgId,
          lastTaskId: candidate.taskId || 'incoming',
        });
      } else {
        const isFollowUpSend = realLastSender === 'operator' || candidatePreset === 'follow_up';
        const nextFollowUpCount = isFollowUpSend ? liveFollowState.effectiveCount + 1 : 0;
        followUpTrackRef.current.set(candidate.id, {
          count: nextFollowUpCount,
          lastFollowUpAtMs: Date.now(),
          lastClientMsgId: liveClientMsgId,
        });
        saveFollowUpTrack();

        const followUpCap = Math.max(
          1,
          Math.min(CHAT_CYCLE_MAX_LIMIT, autoPilotConfig.maxNoReplyFollowUps ?? MAX_NO_REPLY_FOLLOWUPS)
        );
        autoPilotCooldownRef.current.set(candidate.id, {
          until:
            Date.now() +
            (nextFollowUpCount >= followUpCap
              ? 24 * 60 * 60_000
              : FOLLOWUP_WAIT_MS),
          lastClientMsgId: liveClientMsgId,
          lastTaskId: '',
        });
        lastFollowUpSentAtRef.current = Date.now();
      }

      if (effectiveDeliveryMode === 'auto_send') {
        const minDelay = Math.max(1, Math.min(30, autoPilotConfig.minDelaySeconds ?? 2));
        const maxDelay = Math.max(minDelay, Math.min(30, autoPilotConfig.maxDelaySeconds ?? 5));
        const delaySeconds = Number((minDelay + Math.random() * (maxDelay - minDelay)).toFixed(1));
        const delayMs = Math.max(500, Math.round(delaySeconds * 1000));
        const startedAtMs = Date.now();

        const targetConvId = candidate.id;
        const targetProfileId = candidate.profileId;
        const targetClientName = candidate.clientName;
        const targetReason = candidateReason;

        setAutoPilotPending({
          conversationId: targetConvId,
          profileId: targetProfileId,
          profileName: profName,
          clientName: targetClientName,
          reason: targetReason,
          text: cleaned,
          startedAtMs,
          sendAtMs: startedAtMs + delayMs,
          delaySeconds,
        });
        setAutoPilotStatus(
          `Typing reply for ${targetClientName} (${delaySeconds}s delay)...`
        );

        pendingSendTimerRef.current = window.setTimeout(async () => {
          pendingSendTimerRef.current = null;
          setAutoPilotPending(null);

          const latestCfg = autoPilotConfigRef.current;
          const latestAccEnabled = getAccountAutoPilotSettings(
            latestCfg,
            targetProfileId
          ).enabled;
          if (!manualTrigger && (!latestCfg.enabled || !latestAccEnabled)) {
            const cancelTime = new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            });
            setAutoPilotLogs((prev) => [
              {
                id: `ap-cancel-${Date.now()}`,
                conversationId: targetConvId,
                profileId: targetProfileId,
                clientName: targetClientName,
                profileName: profName,
                reason: targetReason,
                text: `Cancelled on stop: "${cleaned}"`,
                timestamp: cancelTime,
                status: 'cancelled',
              },
              ...prev.slice(0, 39),
            ]);
            setAutoPilotStatus(`Stopped before sending to ${targetClientName}`);
            return;
          }

          await handleSendMessage(targetConvId, cleaned, undefined, 'Auto Pilot');
          const sentTime = new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          });
          setAutoPilotLogs((prev) => [
            {
              id: `ap-${Date.now()}`,
              conversationId: targetConvId,
              profileId: targetProfileId,
              clientName: targetClientName,
              profileName: profName,
              reason: targetReason,
              text: cleaned,
              timestamp: sentTime,
              status: 'sent',
            },
            ...prev.slice(0, 39),
          ]);
          setAutoPilotStatus(`Sent to ${targetClientName} at ${sentTime}`);

          const nextCfg = autoPilotConfigRef.current;
          if (nextCfg.enabled && nextCfg.replyIncomingTasks && authModeRef.current !== 'login') {
            const currentList =
              authModeRef.current === 'live'
                ? liveConversationsRef.current
                : demoConversationsRef.current;
            if (hasPendingIncomingTask(currentList)) {
              setTimeout(() => {
                if (
                  autoPilotConfigRef.current.enabled &&
                  !autoPilotRunningRef.current &&
                  pendingSendTimerRef.current === null
                ) {
                  void autoPilotStepRef.current();
                }
              }, 350);
            }
          }
        }, delayMs);
      } else {
        setAutoPilotDrafts((prev) => ({...prev, [candidate!.id]: cleaned}));
        setAutoPilotLogs((prev) => [
          {
            id: `ap-${Date.now()}`,
            conversationId: candidate!.id,
            profileId: candidate!.profileId,
            clientName: candidate!.clientName,
            profileName: profName,
            reason: candidateReason,
            text: cleaned,
            timestamp: timeStr,
            status: 'drafted',
          },
          ...prev.slice(0, 39),
        ]);
        setAutoPilotStatus(`Draft prepared for manual approval (${candidate.clientName})`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Auto Pilot paused on cycle error';
      setAutoPilotStatus(msg);
      setAutoPilotError(msg);
      if (/session expired|please sign in again/i.test(msg)) {
        cancelPendingAutoPilot('Session expired');
        setAutoPilotConfig((prev) => ({...prev, enabled: false}));
        setSyncError(msg);
      }
    } finally {
      autoPilotRunningRef.current = false;
      setAutoPilotBusy(false);

      const cfg = autoPilotConfigRef.current;
      if (
        cfg.enabled &&
        cfg.replyIncomingTasks &&
        authModeRef.current !== 'login' &&
        pendingSendTimerRef.current === null
      ) {
        const currentList =
          authModeRef.current === 'live' ? liveConversationsRef.current : demoConversationsRef.current;
        if (hasPendingIncomingTask(currentList)) {
          setTimeout(() => {
            if (
              autoPilotConfigRef.current.enabled &&
              !autoPilotRunningRef.current &&
              pendingSendTimerRef.current === null
            ) {
              void autoPilotStepRef.current();
            }
          }, 450);
        }
      }
    }
  };

  const handleApproveAutoPilotDraft = async (convId: string) => {
    const draftText = autoPilotDrafts[convId];
    if (!draftText?.trim()) return;
    const conv = activeConversations.find((c) => c.id === convId);
    const profName =
      activeProfiles.find((p) => p.id === conv?.profileId)?.name || 'Assigned Profile';
    setAutoPilotDrafts((prev) => {
      const next = {...prev};
      delete next[convId];
      return next;
    });
    await handleSendMessage(convId, draftText.trim(), undefined, 'Auto Pilot');
    const timeStr = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    setAutoPilotLogs((prev) => [
      {
        id: `ap-approve-${Date.now()}`,
        conversationId: convId,
        profileId: conv?.profileId,
        clientName: conv?.clientName || 'Client',
        profileName: profName,
        reason: 'Manual Approval',
        text: draftText.trim(),
        timestamp: timeStr,
        status: 'sent',
      },
      ...prev.slice(0, 39),
    ]);
    setAutoPilotStatus(`Approved & sent to ${conv?.clientName || 'client'}`);
  };

  const handleDiscardAutoPilotDraft = (convId: string) => {
    setAutoPilotDrafts((prev) => {
      if (!prev[convId]) return prev;
      const next = {...prev};
      delete next[convId];
      return next;
    });
  };

  campaignTickRef.current = () => {
    const now = Date.now();
    for (const camp of campaigns) {
      if (!camp.active) continue;
      const dueAt = campaignNextRunAt[camp.id];
      if (!dueAt) {
        setCampaignNextRunAt((prev) => ({
          ...prev,
          [camp.id]: now + (camp.countdownSeconds ?? 244) * 1000,
        }));
        continue;
      }
      if (dueAt > now) continue;

      // Reset timer immediately so it does not re-trigger on next tick
      const baseSec = camp.countdownSeconds ?? 244;
      const jitterSec = Math.max(20, Math.round(baseSec * (0.85 + Math.random() * 0.3)));
      setCampaignNextRunAt((prev) => ({...prev, [camp.id]: now + jitterSec * 1000}));

      const slots =
        camp.slots && camp.slots.length > 0
          ? camp.slots.filter((s) => s.text.trim() || s.mediaId)
          : camp.previewText.trim()
          ? [{text: camp.previewText.trim()}]
          : [];
      if (slots.length === 0) continue;

      const sentSet = campaignSentHistoryRef.current.get(camp.id) ?? new Set<string>();
      const sType = (camp.sendingType || camp.audience || '').toLowerCase();
      if (sType.includes('mail')) continue;
      const targetConv = activeConversations.find((c) => {
        if (c.isBlocked) return false;
        if (c.channel === 'mail') return false;
        if (camp.profileId && camp.profileId !== 'all' && c.profileId !== camp.profileId) {
          return false;
        }
        if (sentSet.has(c.id)) return false;
        if (c.chatLimitsLeft === 0) {
          return false;
        }
        if (sType.includes('new limits')) return Boolean(c.isNewLimit || c.incomingLabel === 'New limits');
        if (sType.includes('online')) return c.isOnline;
        if (sType.includes('saved')) return c.isBookmarked;
        if (sType.includes('unanswered')) {
          return Boolean(
            c.isUnanswered ||
              c.unreadCount > 0 ||
              c.messages[c.messages.length - 1]?.sender === 'client'
          );
        }
        return true;
      });

      if (!targetConv) continue;

      let chosenSlot = slots[0];
      if (camp.messageAmount === 'sequential') {
        const idx = campaignSeqIndexRef.current.get(camp.id) ?? 0;
        chosenSlot = slots[idx % slots.length];
        campaignSeqIndexRef.current.set(camp.id, idx + 1);
      } else {
        chosenSlot = slots[Math.floor(Math.random() * slots.length)];
      }

      const firstName = targetConv.clientName.split(' ')[0] || targetConv.clientName;
      const finalText = chosenSlot.text.trim().replace(/\{name\}/gi, firstName);
      if (!checkAntiMisleadPolicy(finalText).isClean) continue;

      sentSet.add(targetConv.id);
      campaignSentHistoryRef.current.set(camp.id, sentSet);
      const asset = chosenSlot.mediaId
        ? activeMedia.find((m) => m.id === chosenSlot.mediaId)
        : undefined;

      void handleSendMessage(targetConv.id, finalText, asset, 'Sending');
      setCampaigns((prev) =>
        prev.map((item) =>
          item.id === camp.id ? {...item, sentCount: item.sentCount + 1} : item
        )
      );
    }
  };

  const getTalkedToConversations = (list: Conversation[]) =>
    list.filter(
      (conv) =>
        Boolean(followUpMeta[conv.id]) ||
        conv.messages.some((m) => m.sender === 'operator' && isRealChatText(m.text))
    );

  const followUpReportRows: FollowUpReportRow[] = getTalkedToConversations(activeConversations)
    .map((conv) => {
      const {tuId, ruId, channel} = parsePairFromConversation(conv, conv.id);
      const prof = activeProfiles.find((p) => p.id === (conv.profileId || tuId));
      const meta = followUpMeta[conv.id];
      const realMsgs = conv.messages.filter((m) => isRealChatText(m.text));
      const opMsgs = realMsgs.filter((m) => m.sender === 'operator');
      const lastOpMsg = opMsgs[opMsgs.length - 1];
      const lastRealMsg = realMsgs[realMsgs.length - 1];
      const lastReply = meta?.lastReply || lastOpMsg?.text || '';
      const category = classifyFollowUpCategory(conv);

      let lastClientIdx = -1;
      let lastClientMsgId = 'none';
      for (let i = realMsgs.length - 1; i >= 0; i--) {
        if (realMsgs[i].sender === 'client') {
          lastClientIdx = i;
          lastClientMsgId = realMsgs[i].id;
          break;
        }
      }
      let trailingOps = 0;
      for (let i = realMsgs.length - 1; i > lastClientIdx; i--) {
        if (realMsgs[i].sender === 'operator') trailingOps += 1;
        else break;
      }

      const storedTrack = followUpTrackRef.current.get(conv.id);
      const storedCount =
        storedTrack && storedTrack.lastClientMsgId === lastClientMsgId ? storedTrack.count : 0;
      const hasNoResponse = lastRealMsg ? lastRealMsg.sender === 'operator' : Boolean(meta);
      const ruResponded = Boolean(lastRealMsg && lastRealMsg.sender === 'client');
      const inferredFollowUps = hasNoResponse ? Math.max(0, trailingOps - 1) : 0;
      const chatFollowUpCount =
        channel === 'chat' && hasNoResponse ? Math.max(inferredFollowUps, storedCount) : 0;
      const exceededThreeFollowUps =
        channel === 'chat' && hasNoResponse && chatFollowUpCount > MAX_NO_REPLY_FOLLOWUPS;
      const forFollowUp = channel === 'chat' && hasNoResponse;

      const latestActivityMs =
        meta?.followedUpAtMs ??
        lastOpMsg?.timestampMs ??
        lastRealMsg?.timestampMs ??
        conv.lastMessageAtMs ??
        (conv.isIncomingTask ? Date.now() - 60_000 : 0);
      const contactDate = formatReportDateYmd(latestActivityMs);
      const contactDateTime = formatReportDateTime(
        latestActivityMs,
        meta?.followedUpAt || lastOpMsg?.timestamp || conv.lastMessageTime
      );

      const hasClientReply = realMsgs.some((m) => m.sender === 'client');
      const hasOpMsg = opMsgs.length > 0 || Boolean(meta);
      const hasTwoWayEngagement = hasClientReply && hasOpMsg;

      const paidMediaMsgs = conv.messages.filter(
        (m) => m.sender === 'operator' && Boolean(m.media)
      );
      const paidMediaCount = paidMediaMsgs.length;
      let paidContentType: FollowUpReportRow['paidContentType'] = 'None';
      if (paidMediaMsgs.some((m) => m.media?.type === 'exclusive')) {
        paidContentType = 'EP';
      } else if (
        paidMediaMsgs.some((m) => /video|mp4|clip|mov/i.test(m.media?.title || ''))
      ) {
        paidContentType = 'Video';
      } else if (paidMediaMsgs.some((m) => m.media?.type === 'photo')) {
        paidContentType = 'Photo';
      } else if (
        channel === 'mail' ||
        (meta?.lastReply || '').startsWith('[Mail]')
      ) {
        paidContentType = 'MAIL';
      }

      const inferredLimits = inferCycleLimits(conv);
      const chatLimitsLeft = conv.chatLimitsLeft ?? inferredLimits.chatLimitsLeft;
      const mailLimitsLeft = conv.mailLimitsLeft ?? inferredLimits.mailLimitsLeft;

      return {
        id: conv.id,
        category,
        tuName: prof?.name || `TU #${tuId || conv.profileId}`,
        tuId: tuId || conv.profileId,
        ruNumber: ruId || conv.clientHandle.replace(/^id_/, '') || conv.id,
        ruName: conv.clientName,
        source: meta?.source || 'History',
        channel,
        messagesCount: realMsgs.length || conv.messages.length,
        followedUpAt: meta?.followedUpAt || lastOpMsg?.timestamp || conv.lastMessageTime,
        contactDate,
        contactDateTime,
        chatFollowUpCount,
        hasNoResponse,
        exceededThreeFollowUps,
        forFollowUp,
        ruResponded,
        hasTwoWayEngagement,
        isBlocked: Boolean(conv.isBlocked),
        paidContentType,
        paidMediaCount,
        isOnline: Boolean(conv.isOnline),
        chatLimitsLeft,
        mailLimitsLeft,
        lastReply,
        summary: reportAiSummaries[conv.id] || buildLocalFollowUpSummary(conv, lastReply),
        sortMs: latestActivityMs,
      };
    })
    .sort((a, b) => b.sortMs - a.sortMs || b.messagesCount - a.messagesCount);

  const handleFetchNakausapFromSite = async () => {
    if (authMode !== 'live' || !sessionToken) return;
    setReportFetchingSite(true);
    setReportError(null);
    try {
      const tuIds = liveProfiles.map((p) => p.id);
      const fetchedTalkedTo = await fetchTuTalkedToHistory(
        sessionToken,
        tuIds,
        liveConversationsRef.current,
        {maxPages: 5, maxHydrate: 90}
      );
      if (fetchedTalkedTo.length > 0) {
        setLiveConversations((prev) => mergeConversationsPreservingHistory(fetchedTalkedTo, prev));
      }
    } catch (err) {
      setReportError(
        err instanceof Error ? err.message : 'Unable to fetch TU talked-to history from site.'
      );
    } finally {
      setReportFetchingSite(false);
    }
  };

  const handleGenerateFollowUpSummaries = async () => {
    setReportLoading(true);
    setReportError(null);
    try {
      let workingList = activeConversations;

      if (authMode === 'live' && sessionToken) {
        const talked = getTalkedToConversations(workingList).slice(0, 35);
        const needHydration = talked.filter(
          (c) => c.messages.length <= 1 || c.messages.every((m) => !m.timestampMs)
        );
        if (needHydration.length > 0) {
          const hydratedMap = new Map<string, Conversation['messages']>();
          for (let i = 0; i < needHydration.length; i += 5) {
            const batch = needHydration.slice(i, i + 5);
            const results = await Promise.all(
              batch.map(async (conv) => {
                const {tuId, ruId, channel} = parsePairFromConversation(conv, conv.id);
                if (!tuId || !ruId) return {id: conv.id, msgs: conv.messages};
                const msgs = await fetchLiveMessages(sessionToken, tuId, ruId, channel).catch(
                  () => conv.messages
                );
                return {id: conv.id, msgs: msgs.length > 0 ? msgs : conv.messages};
              })
            );
            for (const r of results) {
              hydratedMap.set(r.id, r.msgs);
            }
          }
          if (hydratedMap.size > 0) {
            workingList = workingList.map((c) => {
              const nextMsgs = hydratedMap.get(c.id);
              if (!nextMsgs) return c;
              const lastMs = nextMsgs.reduce((max, m) => Math.max(max, m.timestampMs ?? 0), 0);
              return {
                ...c,
                messages: nextMsgs,
                lastMessageAtMs: lastMs || c.lastMessageAtMs,
              };
            });
            setLiveConversations(workingList);
          }
        }
      }

      const talkedNow = getTalkedToConversations(workingList)
        .sort((a, b) => {
          const msA = followUpMeta[a.id]?.followedUpAtMs ?? a.lastMessageAtMs ?? 0;
          const msB = followUpMeta[b.id]?.followedUpAtMs ?? b.lastMessageAtMs ?? 0;
          return msB - msA;
        })
        .slice(0, 30);

      if (talkedNow.length === 0) {
        setReportLoading(false);
        return;
      }

      const payloadItems = talkedNow.map((conv) => {
        const {tuId} = parsePairFromConversation(conv, conv.id);
        const prof = activeProfiles.find((p) => p.id === (conv.profileId || tuId));
        const messagesText = conv.messages
          .slice(-18)
          .map((m) => `${m.sender === 'operator' ? 'You' : conv.clientName}: ${m.text}`)
          .join('\n');
        return {
          id: conv.id,
          clientName: conv.clientName,
          category: classifyFollowUpCategory(conv),
          tuName: prof?.name || `TU #${tuId || conv.profileId}`,
          messagesText,
        };
      });

      const summaries = await summarizeFollowUpReport(payloadItems, sessionToken);
      if (Object.keys(summaries).length > 0) {
        setReportAiSummaries((prev) => ({...prev, ...summaries}));
      }
    } catch (err) {
      setReportError(
        err instanceof Error
          ? `${err.message} (Showing local chat history summaries instead.)`
          : 'Unable to reach AI summary service — showing local chat summaries.'
      );
    } finally {
      setReportLoading(false);
    }
  };

  const handleOpenFollowUpReport = () => {
    setReportOpen(true);
    if (authMode === 'live' && !reportFetchingSite) {
      void handleFetchNakausapFromSite();
    }
    if (!reportLoading) {
      void handleGenerateFollowUpSummaries();
    }
  };

  const isMobileThreadOpen = activeTab === 'chats' && selectedConversationId !== null;

  const shiftRevenue = activeShifts
    .filter((s) => s.status === 'Active')
    .reduce((sum, s) => sum + s.revenue, 0);
  const monthRevenue = activeShifts.reduce((sum, s) => sum + s.revenue, 0);

  const navItems: {key: TabKey; label: string; icon: typeof MessageSquare}[] = [
    {key: 'chats', label: 'Dialogs', icon: MessageSquare},
    {key: 'search', label: 'Search', icon: Search},
    {key: 'sending', label: 'Sendings', icon: Send},
    {key: 'gallery', label: 'Gallery', icon: ImageIcon},
    {key: 'hub', label: 'Hub', icon: LayoutGrid},
  ];

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-slate-50 dark:bg-[#1b1d20] text-slate-900 dark:text-slate-100 overflow-hidden">
      <OfflineIndicator />

      {/* Top Navigation Bar */}
      <header
        className={`${
          isMobileThreadOpen ? 'hidden lg:flex' : 'flex'
        } h-14 px-4 lg:px-5 items-center justify-between gap-6 bg-white/95 dark:bg-[#24272b] backdrop-blur-md border-b border-slate-200 dark:border-[#32363c] shrink-0 pt-safe z-30`}
      >
        <div className="flex items-center gap-6 min-w-0">
          <a
            href="#chats"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('chats');
              if (window.innerWidth < 1024) setSelectedConversationId(null);
            }}
            className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            Helper App
          </a>

          <nav className="hidden lg:flex items-center gap-1 text-xs font-medium relative">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    if (item.key === 'sending') setSendingSection('sendings');
                    setActiveTab(item.key);
                  }}
                  className={`min-h-[38px] px-3 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    isActive
                      ? 'bg-slate-100 dark:bg-[#31353b] text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-[#2b2e33]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                  {item.key === 'chats' && totalUnread > 0 && (
                    <span className="font-mono text-[11px] tabular-nums text-[#646bd9] dark:text-[#848bf0]">
                      ({totalUnread})
                    </span>
                  )}
                </button>
              );
            })}

            <div className="relative">
              <button
                type="button"
                onClick={() => setMoreMenuOpen((v) => !v)}
                aria-expanded={moreMenuOpen}
                className={`min-h-[38px] px-3 rounded-lg inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                  moreMenuOpen
                    ? 'bg-slate-100 dark:bg-[#31353b] text-slate-900 dark:text-white'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-[#2b2e33]'
                }`}
              >
                <MoreVertical className="w-3.5 h-3.5" />
                <span>More</span>
                <ChevronDown className="w-3 h-3" />
              </button>

              {moreMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setMoreMenuOpen(false)}
                  />
                  <div className="absolute left-0 top-full mt-1.5 w-48 rounded-xl bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#3c4149] shadow-xl py-1.5 z-50">
                    {(
                      [
                        {
                          label: 'Newsfeed',
                          icon: FileText,
                          action: () => {
                            setSendingSection('dispatch');
                            setActiveTab('sending');
                          },
                        },
                        {
                          label: 'Manage Media',
                          icon: ImageIcon,
                          action: () => setActiveTab('gallery'),
                        },
                        {
                          label: 'Manage Replies',
                          icon: MessageSquareText,
                          action: () => {
                            setSendingSection('replies');
                            setActiveTab('sending');
                          },
                        },
                        {
                          label: 'Virtual Gifts',
                          icon: Gift,
                          action: () => setActiveTab('gallery'),
                        },
                        {
                          label: 'Real Present',
                          icon: List,
                          action: () => setActiveTab('gallery'),
                        },
                        {
                          label: 'Search',
                          icon: Search,
                          action: () => setActiveTab('search'),
                        },
                        {
                          label: 'Guide',
                          icon: HelpCircle,
                          action: () => setActiveTab('hub'),
                        },
                        {
                          label: 'Follow-Up Report',
                          icon: FileSpreadsheet,
                          action: () => handleOpenFollowUpReport(),
                        },
                      ] as const
                    ).map((entry) => {
                      const EntryIcon = entry.icon;
                      return (
                        <button
                          key={entry.label}
                          type="button"
                          onClick={() => {
                            entry.action();
                            setMoreMenuOpen(false);
                          }}
                          className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#353940] flex items-center gap-2.5"
                        >
                          <EntryIcon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>{entry.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </nav>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <div className="hidden lg:flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400 border-r border-slate-200 dark:border-[#34383e] pr-4">
            <span className="whitespace-nowrap">
              Profiles{' '}
              <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {activeProfiles.length}/{activeProfiles.length}
              </strong>
            </span>
            <span className="whitespace-nowrap">
              Month{' '}
              <strong className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                ${monthRevenue.toFixed(2)}
              </strong>
            </span>
            <span className="whitespace-nowrap">
              Shift{' '}
              <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                ${shiftRevenue.toFixed(2)}
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-[#373b42] bg-slate-100/90 dark:bg-[#2b2e33] overflow-hidden shrink-0">
              <button
                type="button"
                onClick={() => setAutoPilotOpen(true)}
                title="Configure Auto Pilot (Optional)"
                className="min-h-[36px] px-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-[#353940] transition-colors"
              >
                <Bot
                  className={`w-3.5 h-3.5 ${
                    autoPilotConfig.enabled
                      ? 'text-emerald-500 animate-pulse'
                      : 'text-slate-400 dark:text-slate-400'
                  }`}
                />
                <span className="hidden sm:inline">Auto Pilot</span>
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={autoPilotConfig.enabled}
                aria-label="Toggle Auto Pilot"
                onClick={() =>
                  setAutoPilotConfig((prev) => ({...prev, enabled: !prev.enabled}))
                }
                className={`min-h-[36px] px-2 text-[11px] font-semibold transition-colors border-l border-slate-200 dark:border-[#373b42] ${
                  autoPilotConfig.enabled
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-[#353940]'
                }`}
              >
                {autoPilotConfig.enabled ? 'ON' : 'OFF'}
              </button>
            </div>

            <button
              type="button"
              onClick={handleOpenFollowUpReport}
              title="Open Old & New Follow-Up Report"
              aria-label="Open Follow-Up Report"
              className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-[#373b42] bg-slate-100/90 dark:bg-[#2b2e33] hover:bg-slate-200/70 dark:hover:bg-[#353940] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-500" />
              <span className="hidden sm:inline">Report</span>
            </button>

            {authMode === 'live' && sessionToken && (
              <button
                type="button"
                onClick={() => loadLiveWorkspace(sessionToken, liveProfiles, false)}
                disabled={syncingLive}
                aria-label="Refresh conversations"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#31353b]"
              >
                <RefreshCw className={`w-4 h-4 ${syncingLive ? 'animate-spin' : ''}`} />
              </button>
            )}
            <PWAInstallButton compact />
          </div>
        </div>
      </header>

      {syncError && (
        <div className="px-4 py-2 bg-rose-50 dark:bg-rose-950/60 border-b border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <span className="truncate">{syncError}</span>
          <button
            type="button"
            onClick={() => setSyncError(null)}
            className="text-xs font-semibold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Workspace Area */}
      <main className="flex-1 min-h-0 flex flex-col">
        {activeTab === 'chats' && (
          <MultichatView
            profiles={activeProfiles}
            conversations={activeConversations}
            quickReplies={QUICK_REPLIES}
            mediaAssets={activeMedia}
            selectedConversationId={selectedConversationId}
            hasMoreConversations={authMode === 'live' && Boolean(conversationsCursor)}
            loadingMore={loadingMore}
            filterLoading={filterLoading}
            profileLoading={profileLoading}
            onLoadMoreConversations={handleLoadMoreConversations}
            onFilterChange={handleFilterConversations}
            onRefreshProfile={authMode === 'live' ? handleRefreshProfile : undefined}
            onSelectConversation={handleSelectConversation}
            onSendMessage={handleSendMessage}
            onToggleBookmark={handleToggleBookmark}
            onUpdateNote={handleUpdateNote}
            onUpdateProfilePersona={handleUpdateProfilePersona}
            autoPilotEnabled={autoPilotConfig.enabled}
            autoPilotDraft={
              selectedConversationId ? autoPilotDrafts[selectedConversationId] : undefined
            }
            autoPilotTyping={
              autoPilotPending && autoPilotPending.conversationId === selectedConversationId
                ? autoPilotPending
                : null
            }
            onConsumeAutoPilotDraft={(convId) =>
              setAutoPilotDrafts((prev) => {
                if (!prev[convId]) return prev;
                const next = {...prev};
                delete next[convId];
                return next;
              })
            }
            onOpenAutoPilot={() => setAutoPilotOpen(true)}
            tuSyncLoading={tuSyncLoading}
            onSyncTuProfiles={authMode === 'live' ? handleSyncTuProfiles : undefined}
            mediaLoading={mediaLoading}
            onSyncMedia={authMode === 'live' ? handleSyncMedia : undefined}
            onFetchMailAndChatHistory={
              authMode === 'live' && sessionToken
                ? async (conv) => {
                    const {tuId, ruId} = parsePairFromConversation(conv, conv.id);
                    if (!tuId || !ruId) return {mailMessages: [], chatMessages: []};
                    return fetchMailAndChatHistory(sessionToken, tuId, ruId);
                  }
                : undefined
            }
            onGenerateMail={(params) => generateHighQualityMail(params, sessionToken)}
            onSendMail={handleSendMailBundle}
            onGenerateAiCopy={(params: {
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
            }) => generateAiCopy(params, sessionToken)}
          />
        )}

        {activeTab === 'search' && (
          <SearchView
            profiles={activeProfiles}
            candidates={searchCandidates}
            loading={searchLoading}
            errorMessage={searchError}
            isLiveMode={authMode === 'live'}
            onSearch={handleSearchProfiles}
            onSendChatRequest={handleSendChatRequest}
            onOpenDialog={(convId) => {
              void handleSelectConversation(convId);
              setActiveTab('chats');
            }}
            onGenerateAiCopy={(params) => generateAiCopy(params, sessionToken)}
          />
        )}

        {activeTab === 'sending' && (
          <SendingView
            campaigns={campaigns}
            profiles={activeProfiles}
            conversations={activeConversations}
            quickReplies={QUICK_REPLIES}
            mediaAssets={activeMedia}
            campaignNextRunAt={campaignNextRunAt}
            initialSection={sendingSection}
            autoPilotEnabled={autoPilotConfig.enabled}
            onToggleAutoPilot={() =>
              setAutoPilotConfig((prev) => ({...prev, enabled: !prev.enabled}))
            }
            onOpenAutoPilot={() => setAutoPilotOpen(true)}
            onOpenReport={handleOpenFollowUpReport}
            onToggleCampaign={handleToggleCampaign}
            onToggleAllCampaigns={handleToggleAllCampaigns}
            onDeleteCampaign={handleDeleteCampaign}
            onStartAllIcebreakers={handleStartAllIcebreakers}
            onAddCampaign={handleAddCampaign}
            onSendDirect={(convId, text, asset) => handleSendMessage(convId, text, asset, 'Sending')}
            onOpenDialog={(convId) => {
              void handleSelectConversation(convId);
              setActiveTab('chats');
            }}
            onGenerateAiCopy={(params) => generateAiCopy(params, sessionToken)}
          />
        )}

        {activeTab === 'gallery' && (
          <GalleryView
            mediaAssets={activeMedia}
            profiles={activeProfiles}
            conversations={activeConversations}
            mediaLoading={mediaLoading}
            onSyncMediaAll={authMode === 'live' ? () => void handleSyncMedia() : undefined}
            onSyncProfileMedia={
              authMode === 'live' ? (tuId) => void handleSyncMedia(tuId) : undefined
            }
            onSendAssetToChat={handleSendAssetFromGallery}
          />
        )}

        {activeTab === 'hub' && (
          <OperatorHubView
            mode={authMode === 'live' ? 'live' : 'demo'}
            connectedEmail={connectedEmail}
            operatorName={operatorProfile.name}
            operatorCabinet={operatorProfile.cabinet}
            onUpdateOperator={(name, cabinet) => setOperatorProfile({name, cabinet})}
            onSignOut={handleSignOut}
            onGoToSignIn={() => setAuthMode('login')}
            shifts={activeShifts}
            isDark={isDark}
            onToggleTheme={() => setIsDark((d) => !d)}
            onResetWorkspace={handleResetWorkspace}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Primary mobile navigation"
        className={`${
          isMobileThreadOpen ? 'hidden' : 'grid'
        } lg:hidden fixed bottom-0 left-0 right-0 z-40 grid-cols-5 h-[60px] pb-safe bg-white/95 dark:bg-[#24272b]/95 backdrop-blur-md border-t border-slate-200 dark:border-[#32363c]`}
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setActiveTab(item.key)}
              className={`relative flex flex-col items-center justify-center min-h-[44px] transition-colors ${
                isActive
                  ? 'text-[#646bd9] dark:text-[#848bf0]'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <div className="relative">
                <Icon className="w-[22px] h-[22px]" strokeWidth={isActive ? 2.25 : 1.75} />
                {item.key === 'chats' && totalUnread > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#646bd9] text-white text-[10px] font-mono font-semibold tabular-nums flex items-center justify-center">
                    {totalUnread}
                  </span>
                )}
              </div>
              <span className="text-[11px] font-medium tracking-tight mt-0.5 whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      <AutoPilotModal
        open={autoPilotOpen}
        config={autoPilotConfig}
        profiles={activeProfiles}
        conversations={activeConversations}
        logs={autoPilotLogs}
        busy={autoPilotBusy}
        statusText={autoPilotStatus}
        pendingReply={autoPilotPending}
        drafts={autoPilotDrafts}
        geminiStatus={geminiStatus}
        errorNotification={autoPilotError}
        onClose={() => setAutoPilotOpen(false)}
        onUpdateConfig={(patch) => {
          if (patch.enabled === false) {
            cancelPendingAutoPilot('Stopped by operator');
          }
          setAutoPilotConfig((prev) => ({...prev, ...patch}));
        }}
        onUpdateProfilePersona={handleUpdateProfilePersona}
        tuSyncLoading={tuSyncLoading}
        onSyncTuProfiles={authMode === 'live' ? handleSyncTuProfiles : undefined}
        onCancelPending={() => cancelPendingAutoPilot('Cancelled by operator')}
        onApproveDraft={(convId) => void handleApproveAutoPilotDraft(convId)}
        onDiscardDraft={handleDiscardAutoPilotDraft}
        onRefreshGeminiStatus={() => void refreshGeminiStatus()}
        onDismissError={() => setAutoPilotError(null)}
        onRunNow={() => void autoPilotStepRef.current(true)}
        onClearLogs={() => setAutoPilotLogs([])}
        onOpenConversation={(convId) => {
          void handleSelectConversation(convId);
          setActiveTab('chats');
        }}
        onOpenReport={handleOpenFollowUpReport}
      />

      <FollowUpReportModal
        open={reportOpen}
        rows={followUpReportRows}
        profiles={activeProfiles}
        operatorName={operatorProfile.name}
        loading={reportLoading}
        fetchingSite={reportFetchingSite}
        isLiveMode={authMode === 'live'}
        error={reportError}
        onClose={() => setReportOpen(false)}
        onFetchFromSite={authMode === 'live' ? () => void handleFetchNakausapFromSite() : undefined}
        onRefreshSummaries={() => void handleGenerateFollowUpSummaries()}
        onOpenConversation={(convId) => {
          void handleSelectConversation(convId);
          setActiveTab('chats');
        }}
      />
    </div>
  );
}
