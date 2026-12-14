export type TabKey = 'chats' | 'search' | 'sending' | 'gallery' | 'hub';

export type ChatFilter =
  | 'active'
  | 'vip'
  | 'premium'
  | 'saved'
  | 'unanswered'
  | 'new_limits'
  | 'gift_eligible'
  | 'tu_history'
  | 'ru_24'
  | 'manually_sent'
  | 'all'
  | 'blocked'
  | 'incoming'
  | 'unread'
  | 'bookmarked'
  | 'online';

export type ChatMode =
  | 'auto'
  | 'friendly'
  | 'casual'
  | 'romantic'
  | 'playful'
  | 'flirty'
  | 'professional'
  | 'formal'
  | 'funny'
  | 'supportive';

export type ProfileMode = ChatMode | 'bold' | 'curious';

export interface AssignedProfile {
  id: string;
  name: string;
  handle: string;
  avatar: string;
  unreadCount: number;
  activeChats: number;
  age?: number;
  gender?: string;
  country?: string;
  city?: string;
  about?: string;
  occupation?: string;
  hobbies?: string[];
  personality?: string;
  communicationStyle?: string;
  preferredLanguage?: string;
  relationshipContext?: string;
  languages?: string[];
  maritalStatus?: string;
  goals?: string[];
  lookingFor?: string;
  siteSynced?: boolean;
  lastSyncedAt?: string;
}

export type MessageMediaType = 'photo' | 'audio' | 'gift' | 'exclusive';

export interface ChatMessage {
  id: string;
  sender: 'client' | 'operator';
  text: string;
  timestamp: string;
  timestampMs?: number;
  media?: {
    type: MessageMediaType;
    title: string;
    url?: string;
    price?: number;
    unlocked?: boolean;
  };
}

export interface RuProfileDetails {
  ruId: string;
  name: string;
  age?: number;
  avatarUrl?: string;
  online?: boolean;
  lastSeenText?: string;
  country?: string;
  city?: string;
  maritalStatus?: string;
  birthDate?: string;
  occupation?: string;
  education?: string;
  languages?: string[];
  height?: string;
  weight?: string;
  eyeColor?: string;
  hairColor?: string;
  zodiac?: string;
  children?: string;
  smoking?: string;
  drinking?: string;
  hobbies?: string[];
  movieGenres?: string[];
  musicGenres?: string[];
  goals?: string[];
  about?: string;
  lookingForAge?: string;
  lookingForPersonality?: string[];
  lookingForGender?: string;
  platform?: string;
  mood?: string;
  galleryUrls?: string[];
}

export type AiPresetType =
  | 'convo_reply'
  | 'short_reply'
  | 'icebreaker'
  | 'provo_nudge'
  | 'mail'
  | 'profile_opener'
  | 'chat_request'
  | 'wink_like'
  | 'mood_provo'
  | 'follow_up'
  | 'gift_pitch';

export interface Conversation {
  id: string;
  profileId: string;
  tuId?: string;
  ruId?: string;
  channel?: 'chat' | 'mail';
  chatLimitsLeft?: number;
  mailLimitsLeft?: number;
  isIncomingTask?: boolean;
  incomingLabel?: string;
  taskSubType?: string;
  taskTimer?: string;
  taskExpiresAt?: number;
  taskCreatedAtMs?: number;
  taskIncomingTime?: string;
  taskId?: string;
  isNewLimit?: boolean;
  isVip?: boolean;
  isPremium?: boolean;
  isGiftEligible?: boolean;
  isUnanswered?: boolean;
  isTuHistory?: boolean;
  isRu24?: boolean;
  isManuallySent?: boolean;
  isBlocked?: boolean;
  clientName: string;
  clientHandle: string;
  clientAvatar?: string;
  clientTier: string;
  isOnline: boolean;
  isBookmarked: boolean;
  unreadCount: number;
  lastMessageTime: string;
  lastMessageAtMs?: number;
  totalSpent: number;
  note: string;
  profileDetails?: RuProfileDetails;
  messages: ChatMessage[];
}

export interface QuickReply {
  id: string;
  label: string;
  category: string;
  text: string;
}

export interface SendingSlot {
  text: string;
  mediaId?: string;
  mediaTitle?: string;
}

export interface SendingCampaign {
  id: string;
  title: string;
  profileId: string;
  profileName: string;
  audience: string;
  scheduleLabel: string;
  active: boolean;
  sentCount: number;
  replyRate: number;
  previewText: string;
  sendingType?: string;
  messageAmount?: 'random' | 'sequential';
  slots?: SendingSlot[];
  countdownSeconds?: number;
  tag?: string;
}

export interface MediaAsset {
  id: string;
  rawId?: string | number;
  album: string;
  title: string;
  type: 'photo' | 'video' | 'audio';
  profileId: string;
  url?: string;
  durationOrSize: string;
  status?: string;
  tags?: string[];
  price?: number;
}

export interface ShiftItem {
  id: string;
  day: string;
  window: string;
  cabinet: string;
  status: 'Active' | 'Upcoming' | 'Completed';
  revenue: number;
}

export type AutoPilotMode = 'auto_send' | 'auto_draft';

export interface AccountAutoPilotSettings {
  enabled: boolean;
  chatMode: ChatMode;
  mode?: AutoPilotMode;
}

export interface AutoPilotConfig {
  enabled: boolean;
  mode: AutoPilotMode;
  replyIncomingTasks: boolean;
  provoNewLimits: boolean;
  premiumVipOldConvo: boolean;
  nudgeUnanswered: boolean;
  profileId: string;
  profileMode: ProfileMode;
  useAsianAbbr: boolean;
  humanStyle: boolean;
  charLimit: number;
  intervalSeconds: number;
  followUpIntervalSeconds?: number;
  maxNoReplyFollowUps?: number;
  followUpOffline?: boolean;
  minDelaySeconds?: number;
  maxDelaySeconds?: number;
  accountSettings?: Record<string, AccountAutoPilotSettings>;
}

export interface AutoPilotPendingReply {
  conversationId: string;
  profileId: string;
  profileName: string;
  clientName: string;
  reason: string;
  text: string;
  startedAtMs: number;
  sendAtMs: number;
  delaySeconds: number;
}

export interface AutoPilotLogItem {
  id: string;
  conversationId: string;
  profileId?: string;
  clientName: string;
  profileName: string;
  reason: string;
  text: string;
  timestamp: string;
  status: 'sent' | 'drafted' | 'escalated' | 'cancelled' | 'skipped';
}

export type FollowUpSource = 'Manual' | 'Auto Pilot' | 'Sending' | 'History';

export interface FollowUpMeta {
  source: Exclude<FollowUpSource, 'History'>;
  followedUpAt: string;
  followedUpAtMs: number;
  lastReply: string;
}

export interface FollowUpReportRow {
  id: string;
  category: 'NEW' | 'OLD';
  tuName: string;
  tuId: string;
  ruNumber: string;
  ruName: string;
  source: FollowUpSource;
  channel: 'chat' | 'mail';
  messagesCount: number;
  followedUpAt: string;
  contactDate: string;
  contactDateTime: string;
  chatFollowUpCount: number;
  hasNoResponse: boolean;
  exceededThreeFollowUps: boolean;
  forFollowUp: boolean;
  ruResponded: boolean;
  hasTwoWayEngagement: boolean;
  isBlocked: boolean;
  paidContentType: 'None' | 'Photo' | 'Video' | 'EP' | 'MAIL';
  paidMediaCount: number;
  isOnline: boolean;
  chatLimitsLeft: number;
  mailLimitsLeft: number;
  lastReply: string;
  summary: string;
  sortMs: number;
}

export interface EndorsementSheetRow {
  id: string;
  dateLabel: string;
  operator: string;
  notes: string;
  shift: string;
  tuSid: string;
  tuId: string;
  ruName: string;
  oldRuId: string;
  newRuId: string;
  paidContent: string;
  howManySent: string;
  amFollow: string;
  midFollow: string;
  gyFollow: string;
  source: 'sheet' | 'live' | 'merged';
  conversationId?: string;
}

export interface SearchProfileCandidate {
  id: string;
  tuId: string;
  ruId: string;
  name: string;
  age?: number;
  avatarUrl?: string;
  city?: string;
  country?: string;
  about?: string;
  occupation?: string;
  hobbies?: string[];
  goals?: string[];
  platform?: string;
  isOnline: boolean;
  lastSeenText?: string;
  chatLimitsLeft?: number;
  hasExistingChat?: boolean;
  existingConversationId?: string;
  alreadyRequested?: boolean;
}



