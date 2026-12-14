import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Film,
  Image as ImageIcon,
  Mail,
  MessageSquare,
  RefreshCw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import {AssignedProfile, ChatMessage, Conversation, MediaAsset} from '../types';
import {formatPersonaSummary, GeneratedMailResult} from '../services/helperApi';
import {checkAntiMisleadPolicy, MAIL_SENDING_ENABLED} from '../utils/policyGuard';
import {SafeImage} from './SafeImage';

interface MailComposerModalProps {
  open: boolean;
  conversation: Conversation | null;
  profile: AssignedProfile | null;
  profileMedia: MediaAsset[];
  mediaLoading?: boolean;
  onClose: () => void;
  onSyncMedia?: (tuId: string) => Promise<void> | void;
  onFetchMailAndChatHistory?: (
    conversation: Conversation
  ) => Promise<{mailMessages: ChatMessage[]; chatMessages: ChatMessage[]}>;
  onGenerateMail: (params: {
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
  onSendMail: (
    conversationId: string,
    mailBody: string,
    attachments: MediaAsset[],
    chatNotice?: string,
    subject?: string
  ) => Promise<void> | void;
}

function stripHtmlAndEmojis(text: string): string {
  return text
    .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu, '')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function countSentences(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  const parts = cleaned.match(/[^.!?]+[.!?]+(?:\s|$)/g);
  return parts ? parts.length : 1;
}

function countQuestions(text: string): number {
  return (text.match(/\?/g) ?? []).length;
}

function scoreAssetRelevance(asset: MediaAsset, keywords: string[]): number {
  const hay = `${asset.title} ${asset.album}`.toLowerCase();
  let score = 0;
  for (const kw of keywords) {
    if (kw.length >= 3 && hay.includes(kw)) score += 2;
  }
  return score;
}

function formatHistoryLines(messages: ChatMessage[], clientName: string): string {
  return messages
    .slice(-24)
    .filter((m) => Boolean(m.text?.trim()) && m.text !== 'Open mail history' && m.text !== 'Open chat history')
    .map((m) => `${m.sender === 'operator' ? 'You' : clientName}: ${m.text}`)
    .join('\n');
}

export const MailComposerModal: React.FC<MailComposerModalProps> = ({
  open,
  conversation,
  profile,
  profileMedia,
  mediaLoading = false,
  onClose,
  onSyncMedia,
  onFetchMailAndChatHistory,
  onGenerateMail,
  onSendMail,
}) => {
  const [mailMode, setMailMode] = useState<'first' | 'followup'>('first');
  const [contextSource, setContextSource] = useState<'both' | 'mail' | 'chat'>('both');
  const [mailHistory, setMailHistory] = useState<ChatMessage[]>([]);
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [subject, setSubject] = useState('');
  const [topic, setTopic] = useState('');
  const [body, setBody] = useState('');
  const [chatNotice, setChatNotice] = useState('');
  const [sendChatNotice, setSendChatNotice] = useState(false);
  const [extraNote, setExtraNote] = useState('');
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<string[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickerMode, setPickerMode] = useState<'none' | 'photos' | 'video'>('none');
  const [selectedAlbum, setSelectedAlbum] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ready' | 'preSpecial' | 'special'>('ready');
  const [useAsianAbbr, setUseAsianAbbr] = useState(true);

  const photos = useMemo(
    () => profileMedia.filter((m) => m.type === 'photo'),
    [profileMedia]
  );
  const videos = useMemo(
    () => profileMedia.filter((m) => m.type === 'video'),
    [profileMedia]
  );
  const availableAlbums = useMemo(() => {
    const activeList = pickerMode === 'video' ? videos : photos;
    const unique = Array.from(new Set(activeList.map((m) => m.album || 'All Photos').filter(Boolean)));
    return unique.sort((a, b) => a.localeCompare(b));
  }, [photos, videos, pickerMode]);

  const matchesStatusFilter = (asset: MediaAsset): boolean => {
    if (statusFilter === 'all') return true;
    const st = (asset.status ?? asset.durationOrSize ?? '').toLowerCase();
    const tags = (asset.tags ?? []).map((t) => t.toLowerCase());
    if (statusFilter === 'ready') {
      return !asset.status || st === 'ready' || st === 'approved';
    }
    if (statusFilter === 'preSpecial') {
      return tags.includes('prespecial') || st.includes('pre-special') || st.includes('prespecial');
    }
    if (statusFilter === 'special') {
      return (
        tags.includes('special') ||
        tags.includes('specialplus') ||
        st === 'special' ||
        st === 'special+'
      );
    }
    return true;
  };

  const filteredPickerPhotos = useMemo(
    () =>
      photos.filter(
        (p) =>
          (selectedAlbum === 'ALL' || (p.album || 'All Photos') === selectedAlbum) &&
          matchesStatusFilter(p)
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [photos, selectedAlbum, statusFilter]
  );
  const filteredPickerVideos = useMemo(
    () =>
      videos.filter(
        (v) =>
          (selectedAlbum === 'ALL' || (v.album || 'All Photos') === selectedAlbum) &&
          matchesStatusFilter(v)
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [videos, selectedAlbum, statusFilter]
  );

  const maxPhotos = mailMode === 'followup' ? 4 : 5;
  const targetDefaultPhotos = mailMode === 'followup' ? 3 : 5;

  const isMailSafeAsset = (asset: MediaAsset): boolean => {
    if (/^(photo|video|audio)-/.test(asset.id)) return false;
    const st = (asset.status ?? '').toLowerCase();
    if (st && st !== 'ready' && st !== 'approved') return false;
    const tags = (asset.tags ?? []).map((t) => t.toLowerCase());
    if (tags.includes('specialplus') || tags.includes('erotic')) return false;
    return true;
  };

  const autoPickAttachments = (
    mode: 'first' | 'followup',
    mailMsgs: ChatMessage[],
    chatMsgs: ChatMessage[],
    currentTopic: string
  ) => {
    if (!conversation) return {photoIds: [] as string[], videoId: null as string | null};
    const rawContext = [
      ...(conversation.profileDetails?.hobbies ?? []),
      conversation.profileDetails?.about ?? '',
      ...mailMsgs.slice(-6).map((m) => m.text),
      ...chatMsgs.slice(-8).map((m) => m.text),
      currentTopic,
    ]
      .join(' ')
      .toLowerCase();
    const keywords = Array.from(
      new Set(rawContext.split(/[^a-z0-9]+/).filter((w) => w.length >= 4))
    );

    const eligiblePhotos = photos.filter(isMailSafeAsset);
    const photoPool = eligiblePhotos.length > 0 ? eligiblePhotos : photos;
    const rankedPhotos = [...photoPool].sort(
      (a, b) => scoreAssetRelevance(b, keywords) - scoreAssetRelevance(a, keywords)
    );

    const eligibleVideos = videos.filter(isMailSafeAsset);
    const videoPool = eligibleVideos.length > 0 ? eligibleVideos : videos;
    const rankedVideos = [...videoPool].sort(
      (a, b) => scoreAssetRelevance(b, keywords) - scoreAssetRelevance(a, keywords)
    );

    const desiredPhotos = mode === 'followup' ? 3 : 5;
    const pickedPhotos = rankedPhotos.slice(0, desiredPhotos).map((p) => p.id);
    const pickedVideo = mode === 'first' ? rankedVideos[0]?.id ?? null : null;
    return {photoIds: pickedPhotos, videoId: pickedVideo};
  };

  // Sync attachment counts if media finishes loading after modal opens
  useEffect(() => {
    if (!open || !conversation) return;
    setSelectedPhotoIds((prev) => {
      const valid = prev.filter((id) => photos.some((p) => p.id === id)).slice(0, maxPhotos);
      if (valid.length >= targetDefaultPhotos || valid.length === photos.length) return valid;
      const {photoIds} = autoPickAttachments(mailMode, mailHistory, chatHistory, topic);
      const merged = [...valid];
      for (const pid of photoIds) {
        if (merged.length >= targetDefaultPhotos) break;
        if (!merged.includes(pid)) merged.push(pid);
      }
      return merged;
    });
    if (mailMode === 'first') {
      setSelectedVideoId((prev) => {
        if (prev && videos.some((v) => v.id === prev)) return prev;
        return videos[0]?.id ?? null;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, conversation?.id, photos, videos, mailMode]);

  const runGeneration = async (opts?: {
    overrideMode?: 'first' | 'followup';
    overrideSource?: 'both' | 'mail' | 'chat';
    overrideMailMsgs?: ChatMessage[];
    overrideChatMsgs?: ChatMessage[];
    overridePhotoIds?: string[];
    overrideVideoId?: string | null;
  }) => {
    if (!conversation || generating) return;
    setGenerating(true);
    setError(null);
    try {
      const activeMode = opts?.overrideMode ?? mailMode;
      const activeSource = opts?.overrideSource ?? contextSource;
      const activeMailMsgs = opts?.overrideMailMsgs ?? mailHistory;
      const activeChatMsgs = opts?.overrideChatMsgs ?? chatHistory;
      const activePhotoIds = opts?.overridePhotoIds ?? selectedPhotoIds;
      const activeVideoId = opts?.overrideVideoId !== undefined ? opts.overrideVideoId : selectedVideoId;

      const d = conversation.profileDetails;
      const summaryLines = [
        d?.age ? `Age: ${d.age}` : null,
        d?.city || d?.country ? `Location: ${[d?.city, d?.country].filter(Boolean).join(', ')}` : null,
        d?.hobbies?.length ? `Preferences / Hobbies: ${d.hobbies.join(', ')}` : null,
        d?.goals?.length ? `Goals: ${d.goals.join(', ')}` : null,
        d?.about ? `About: ${d.about}` : null,
        conversation.note ? `Operator Note: ${conversation.note}` : null,
      ].filter(Boolean);

      const mailText = formatHistoryLines(activeMailMsgs, conversation.clientName);
      const chatText = formatHistoryLines(activeChatMsgs, conversation.clientName);

      const pickedPhotos = photos.filter((p) => activePhotoIds.includes(p.id));
      const pickedVideo = videos.find((v) => v.id === activeVideoId) || null;
      const attachedTitles = [
        ...pickedPhotos,
        ...(pickedVideo ? [pickedVideo] : []),
      ].map((m) => `${m.type}: ${m.title} (${m.album})`);

      const result = await onGenerateMail({
        clientName: conversation.clientName,
        tuName: profile?.name || 'Me',
        personaSummary: formatPersonaSummary(profile),
        profileSummary: summaryLines.join('\n'),
        lastConversation: chatText,
        mailConversation: mailText,
        contextSource: activeSource,
        mailMode: activeMode,
        photoCount: pickedPhotos.length || (activeMode === 'followup' ? 3 : 5),
        videoCount: pickedVideo ? 1 : activeMode === 'first' ? 1 : 0,
        mediaTitles: attachedTitles,
        extraNote,
        useAsianAbbr,
      });

      setSubject(stripHtmlAndEmojis(result.subject));
      setTopic(stripHtmlAndEmojis(result.topic));
      setBody(stripHtmlAndEmojis(result.body));
      setChatNotice(stripHtmlAndEmojis(result.chatNotice));
      setSendChatNotice((conversation.chatLimitsLeft ?? 0) > 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate AI mail.');
    } finally {
      setGenerating(false);
    }
  };

  // Load both existing Mail letters and latest Chat messages when opened, then auto-generate
  useEffect(() => {
    if (!open || !conversation) return;
    let cancelled = false;

    setSubject('');
    setTopic('');
    setBody('');
    setChatNotice('');
    setError(null);
    setPickerMode('none');
    setSelectedAlbum('ALL');
    setSendChatNotice((conversation.chatLimitsLeft ?? 0) > 0);

    if (photos.length < 25 && onSyncMedia) {
      void onSyncMedia(conversation.tuId || conversation.profileId);
    }

    const bootstrap = async () => {
      setHistoryLoading(true);
      let loadedMail: ChatMessage[] =
        conversation.channel === 'mail' ? conversation.messages : [];
      let loadedChat: ChatMessage[] =
        conversation.channel !== 'mail' ? conversation.messages : [];

      if (onFetchMailAndChatHistory) {
        try {
          const hist = await onFetchMailAndChatHistory(conversation);
          if (hist.mailMessages.length > 0) loadedMail = hist.mailMessages;
          if (hist.chatMessages.length > 0) loadedChat = hist.chatMessages;
        } catch {
          // fallback to existing conversation messages
        }
      }
      if (cancelled) return;

      const meaningfulMail = loadedMail.filter(
        (m) => m.text && m.text !== 'Open mail history'
      );
      const meaningfulChat = loadedChat.filter(
        (m) => m.text && m.text !== 'Open chat history'
      );

      setMailHistory(meaningfulMail);
      setChatHistory(meaningfulChat);
      setHistoryLoading(false);

      const hasExistingMail = meaningfulMail.length > 0 || conversation.channel === 'mail';
      const initialMode: 'first' | 'followup' = hasExistingMail ? 'followup' : 'first';
      const initialSource: 'both' | 'mail' | 'chat' =
        meaningfulMail.length > 0 && meaningfulChat.length > 0
          ? 'both'
          : meaningfulMail.length > 0
          ? 'mail'
          : 'chat';

      setMailMode(initialMode);
      setContextSource(initialSource);

      const picked = autoPickAttachments(initialMode, meaningfulMail, meaningfulChat, '');
      setSelectedPhotoIds(picked.photoIds);
      setSelectedVideoId(picked.videoId);

      await runGeneration({
        overrideMode: initialMode,
        overrideSource: initialSource,
        overrideMailMsgs: meaningfulMail,
        overrideChatMsgs: meaningfulChat,
        overridePhotoIds: picked.photoIds,
        overrideVideoId: picked.videoId,
      });
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, conversation?.id]);

  if (!open || !conversation) return null;

  const selectedPhotos = photos.filter((p) => selectedPhotoIds.includes(p.id));
  const selectedVideo = videos.find((v) => v.id === selectedVideoId) || null;
  const allAttachments = [...selectedPhotos, ...(selectedVideo ? [selectedVideo] : [])];
  const hasUnapprovedAttachment = allAttachments.some((a) => {
    if (/^(photo|video|audio)-/.test(a.id)) return true;
    const st = (a.status ?? '').toLowerCase();
    return Boolean(st && st !== 'ready' && st !== 'approved');
  });

  const sentenceCount = countSentences(body);
  const questionCount = countQuestions(body);
  const mailLeft = conversation.mailLimitsLeft ?? 0;
  const chatLeft = conversation.chatLimitsLeft ?? 0;
  const policyCheck = checkAntiMisleadPolicy(
    `${subject}\n${body}\n${sendChatNotice ? chatNotice : ''}`,
    {isMail: true}
  );

  const handleSwitchMode = (nextMode: 'first' | 'followup') => {
    setMailMode(nextMode);
    if (nextMode === 'followup') {
      setSelectedPhotoIds((prev) => prev.slice(0, 4));
      setSelectedVideoId(null);
    } else {
      const picked = autoPickAttachments('first', mailHistory, chatHistory, topic);
      setSelectedPhotoIds((prev) => {
        const merged = [...prev];
        for (const id of picked.photoIds) {
          if (merged.length >= 5) break;
          if (!merged.includes(id)) merged.push(id);
        }
        return merged.slice(0, 5);
      });
      setSelectedVideoId((prev) => prev ?? picked.videoId);
    }
  };

  const togglePhoto = (id: string) => {
    setSelectedPhotoIds((prev) => {
      if (prev.includes(id)) {
        if (mailMode === 'followup' && prev.length <= 1) {
          return prev; // Keep at least 1 photo for Follow-Up Mail
        }
        return prev.filter((x) => x !== id);
      }
      if (prev.length >= maxPhotos) return [...prev.slice(1), id];
      return [...prev, id];
    });
  };

  const isFollowUpValid =
    mailMode === 'followup'
      ? selectedPhotos.length >= 1 && selectedPhotos.length <= 4
      : true;

  const handleSend = async () => {
    if (!MAIL_SENDING_ENABLED) return;
    const cleanBody = stripHtmlAndEmojis(body);
    if (!cleanBody || sending || !policyCheck.isClean || !isFollowUpValid) return;
    setSending(true);
    setError(null);
    try {
      await onSendMail(
        conversation.id,
        cleanBody,
        allAttachments,
        sendChatNotice && chatLeft > 0 ? stripHtmlAndEmojis(chatNotice) : undefined,
        stripHtmlAndEmojis(subject)
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send mail.');
    } finally {
      setSending(false);
    }
  };

  const photoSlotCount = mailMode === 'followup' ? 4 : 5;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-3xl max-h-[92dvh] rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#24272b] border-t sm:border border-slate-200 dark:border-[#373b42] shadow-2xl flex flex-col overflow-hidden pb-safe"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#32363c] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 text-rose-500 dark:text-rose-400 flex items-center justify-center shrink-0">
              <Mail className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate">
                  AI Mail Writer · {conversation.clientName}
                </h2>
                <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-300">
                  Mail Limit: {mailLeft}
                </span>
                <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded bg-slate-100 dark:bg-[#2e3238] text-slate-600 dark:text-slate-300">
                  Chat Limit: {chatLeft}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                TU: {profile?.name || conversation.profileId} · Max 7 sentences · 2 questions ·{' '}
                {mailMode === 'followup' ? 'Follow-Up (1–4 photos)' : 'First Mail (5 photos + 1 video)'} · No emoji
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Mail Writer"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#31353b]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {!MAIL_SENDING_ENABLED && (
            <div className="px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#1e2024] border border-slate-300 dark:border-[#3c4149] text-xs text-slate-700 dark:text-slate-300 flex items-center gap-2">
              <Mail className="w-4 h-4 shrink-0 text-rose-500" />
              <span>
                <strong>Mail sending is temporarily disabled.</strong> You can still generate, edit, and copy the draft below.
              </span>
            </div>
          )}

          {error && (
            <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* Mail Mode & Convo Context Selectors */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#32363c] p-2.5 space-y-1.5">
              <span className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Mail Type
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSwitchMode('first')}
                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                    mailMode === 'first'
                      ? 'bg-rose-600 text-white'
                      : 'bg-white dark:bg-[#2a2d32] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#3a3e45]'
                  }`}
                >
                  First Mail (5P + 1V)
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchMode('followup')}
                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                    mailMode === 'followup'
                      ? 'bg-[#646bd9] text-white'
                      : 'bg-white dark:bg-[#2a2d32] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#3a3e45]'
                  }`}
                >
                  Follow-Up (1–4P)
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#32363c] p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold text-slate-500 dark:text-slate-400">
                  Base Convo Context
                </span>
                <span className="font-mono text-slate-400">
                  {historyLoading
                    ? 'Loading history...'
                    : `Mail: ${mailHistory.length} · Chat: ${chatHistory.length}`}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    {key: 'both', label: 'Mail + Chat'},
                    {key: 'mail', label: 'Mail Convo'},
                    {key: 'chat', label: 'Latest Chat'},
                  ] as const
                ).map((src) => (
                  <button
                    key={src.key}
                    type="button"
                    onClick={() => setContextSource(src.key)}
                    className={`min-h-[34px] px-2 rounded-lg text-[11px] font-semibold transition-colors inline-flex items-center justify-center gap-1 ${
                      contextSource === src.key
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'bg-white dark:bg-[#2a2d32] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#3a3e45]'
                    }`}
                  >
                    {src.key === 'mail' ? (
                      <Mail className="w-3 h-3" />
                    ) : src.key === 'chat' ? (
                      <MessageSquare className="w-3 h-3" />
                    ) : null}
                    <span className="truncate">{src.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Attachments Tray (5P+1V for First Mail, 1-4P + optional Video for Follow-Up Mail) */}
          <div className="rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#32363c] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <ImageIcon className="w-4 h-4 text-[#646bd9]" />
                <span>
                  {mailMode === 'followup'
                    ? `Follow-Up Attachments (${selectedPhotos.length}/1–4 Photos${
                        selectedVideo ? ' · 1 Video' : ' · Video Optional'
                      })`
                    : `Mandatory Attachments (${selectedPhotos.length}/5 Photos · ${
                        selectedVideo ? '1/1' : '0/1'
                      } Video)`}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {onSyncMedia && (
                  <button
                    type="button"
                    disabled={mediaLoading}
                    onClick={() => onSyncMedia(conversation.tuId || conversation.profileId)}
                    className="min-h-[30px] px-2.5 rounded-lg bg-white dark:bg-[#2a2d32] border border-slate-200 dark:border-[#3a3e45] text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3 h-3 ${mediaLoading ? 'animate-spin' : ''}`} />
                    <span>{mediaLoading ? 'Syncing...' : 'Fetch Media'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPickerMode(pickerMode === 'photos' ? 'none' : 'photos')}
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-medium border ${
                    pickerMode === 'photos'
                      ? 'bg-[#646bd9] border-[#646bd9] text-white'
                      : 'bg-white dark:bg-[#2a2d32] border-slate-200 dark:border-[#3a3e45] text-slate-700 dark:text-slate-200'
                  }`}
                >
                  Pick Photos ({photos.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPickerMode(pickerMode === 'video' ? 'none' : 'video')}
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-medium border ${
                    pickerMode === 'video'
                      ? 'bg-[#646bd9] border-[#646bd9] text-white'
                      : 'bg-white dark:bg-[#2a2d32] border-slate-200 dark:border-[#3a3e45] text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {mailMode === 'followup' ? `Video Optional (${videos.length})` : `Pick Video (${videos.length})`}
                </button>
                {mailMode === 'followup' && selectedVideo && (
                  <button
                    type="button"
                    onClick={() => setSelectedVideoId(null)}
                    className="min-h-[30px] px-2 rounded-lg text-[11px] font-medium text-rose-500 hover:bg-rose-500/10"
                  >
                    Remove Video
                  </button>
                )}
              </div>
            </div>

            {/* Attachment Preview Slots */}
            <div
              className={`grid gap-2 ${
                mailMode === 'followup' ? 'grid-cols-3 sm:grid-cols-5' : 'grid-cols-3 sm:grid-cols-6'
              }`}
            >
              {Array.from({length: photoSlotCount}).map((_, idx) => {
                const photo = selectedPhotos[idx];
                return (
                  <button
                    key={`slot-photo-${idx}`}
                    type="button"
                    onClick={() => (photo ? togglePhoto(photo.id) : setPickerMode('photos'))}
                    title={photo ? 'Click to remove or tap Pick Photos to swap' : 'Pick Photo'}
                    className="aspect-square rounded-lg overflow-hidden border border-slate-200 dark:border-[#363a40] bg-white dark:bg-[#26292e] relative group flex flex-col items-center justify-center"
                  >
                    {photo?.url ? (
                      <SafeImage src={photo.url} alt={photo.title} />
                    ) : photo ? (
                      <span className="px-1 text-[10px] text-center text-slate-600 dark:text-slate-300 truncate w-full">
                        {photo.title}
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-400">
                        {mailMode === 'followup' ? `Optional P${idx + 1}` : `Photo ${idx + 1}`}
                      </span>
                    )}
                    <span className="absolute top-1 left-1 px-1 py-0.5 rounded bg-black/60 text-[9px] font-mono text-white">
                      P{idx + 1}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setPickerMode('video')}
                className={`aspect-square rounded-lg overflow-hidden border bg-white dark:bg-[#26292e] relative flex flex-col items-center justify-center p-1 ${
                  selectedVideo
                    ? 'border-rose-300 dark:border-rose-500/40'
                    : 'border-dashed border-slate-300 dark:border-[#3c4149] opacity-80'
                }`}
              >
                {selectedVideo?.url ? (
                  <SafeImage src={selectedVideo.url} alt={selectedVideo.title} />
                ) : (
                  <Film className="w-5 h-5 text-rose-500" />
                )}
                <span className="mt-1 text-[9px] text-slate-600 dark:text-slate-300 truncate max-w-full">
                  {selectedVideo
                    ? selectedVideo.title
                    : mailMode === 'followup'
                    ? 'Video (Opt.)'
                    : 'Pick 1 Video'}
                </span>
                <span className="absolute top-1 left-1 px-1 py-0.5 rounded bg-rose-600 text-[9px] font-mono text-white">
                  VID
                </span>
              </button>
            </div>

            {/* Expandable Vault Picker */}
            {pickerMode !== 'none' && (
              <div className="pt-2 border-t border-slate-200 dark:border-[#2e3238] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    {(
                      [
                        {key: 'ready', label: 'Approved'},
                        {key: 'preSpecial', label: 'Pre-special'},
                        {key: 'special', label: 'Special'},
                        {key: 'all', label: 'All'},
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.key}
                        type="button"
                        onClick={() => setStatusFilter(st.key)}
                        className={`px-2 py-1 rounded-md text-[10px] font-semibold border transition-colors ${
                          statusFilter === st.key
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'bg-white dark:bg-[#2a2d32] border-slate-200 dark:border-[#3a3e45] text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                  <span className="text-[10px] text-slate-400">
                    {pickerMode === 'video' ? filteredPickerVideos.length : filteredPickerPhotos.length} shown
                  </span>
                </div>

                {availableAlbums.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    <button
                      type="button"
                      onClick={() => setSelectedAlbum('ALL')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap border ${
                        selectedAlbum === 'ALL'
                          ? 'bg-[#646bd9] border-[#646bd9] text-white'
                          : 'bg-white dark:bg-[#2a2d32] border-slate-200 dark:border-[#3a3e45] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      All {pickerMode === 'video' ? 'Videos' : 'Photos'} (
                      {pickerMode === 'video' ? videos.length : photos.length})
                    </button>
                    {availableAlbums.map((alb) => (
                      <button
                        key={alb}
                        type="button"
                        onClick={() => setSelectedAlbum(alb)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap border ${
                          selectedAlbum === alb
                            ? 'bg-[#646bd9] border-[#646bd9] text-white'
                            : 'bg-white dark:bg-[#2a2d32] border-slate-200 dark:border-[#3a3e45] text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {alb}
                      </button>
                    ))}
                  </div>
                )}

                {pickerMode === 'photos' ? (
                  filteredPickerPhotos.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-3 text-center">
                      No matching photos for this filter. Try switching to All or tap Fetch Media above.
                    </p>
                  ) : (
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 max-h-56 overflow-y-auto pr-1">
                      {filteredPickerPhotos.map((photo) => {
                        const active = selectedPhotoIds.includes(photo.id);
                        return (
                          <button
                            key={photo.id}
                            type="button"
                            onClick={() => togglePhoto(photo.id)}
                            className={`relative rounded-lg overflow-hidden border text-left ${
                              active
                                ? 'border-emerald-500 ring-2 ring-emerald-500/40'
                                : 'border-slate-200 dark:border-[#363a40] opacity-85 hover:opacity-100'
                            }`}
                          >
                            <div className="aspect-square bg-slate-200 dark:bg-[#2a2d32]">
                              {photo.url ? (
                                <SafeImage src={photo.url} alt={photo.title} />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center">
                                  <ImageIcon className="w-4 h-4 text-slate-400" />
                                </div>
                              )}
                            </div>
                            <p className="p-1 text-[10px] truncate text-slate-700 dark:text-slate-200">
                              {photo.title}
                            </p>
                            {active && (
                              <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-emerald-600 text-white flex items-center justify-center">
                                <Check className="w-2.5 h-2.5" />
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )
                ) : filteredPickerVideos.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-3 text-center">
                    No videos loaded for {profile?.name || 'this TU'} yet. Tap Fetch Media above.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-44 overflow-y-auto pr-1">
                    {filteredPickerVideos.map((vid) => {
                      const active = selectedVideoId === vid.id;
                      return (
                        <button
                          key={vid.id}
                          type="button"
                          onClick={() => {
                            setSelectedVideoId(active ? null : vid.id);
                            setPickerMode('none');
                          }}
                          className={`flex items-center gap-2 p-2 rounded-lg border text-left ${
                            active
                              ? 'border-rose-500 bg-rose-500/10'
                              : 'border-slate-200 dark:border-[#363a40] bg-white dark:bg-[#26292e]'
                          }`}
                        >
                          <Film className="w-4 h-4 text-rose-500 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-900 dark:text-white truncate">
                              {vid.title}
                            </p>
                            <p className="text-[10px] text-slate-500 truncate">{vid.album}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            {hasUnapprovedAttachment && (
              <div className="px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-700/50 text-[11px] text-amber-800 dark:text-amber-200 flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  One or more selected media items are not Marked &ldquo;Approved (ready)&rdquo; yet — swap them from Pick Photos or tap Fetch Media so mainsite attaches them properly.
                </span>
              </div>
            )}
          </div>

          {/* Topic Focus, Asian Abbr & Regenerate Bar */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={extraNote}
              onChange={(e) => setExtraNote(e.target.value)}
              placeholder="Optional custom focus / topic (leave blank to auto-read Mail + Latest Chat & RU profile)..."
              className="flex-1 min-w-[200px] min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
            />
            <button
              type="button"
              onClick={() => setUseAsianAbbr((v) => !v)}
              className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
                useAsianAbbr
                  ? 'bg-[#646bd9]/15 border-[#646bd9]/40 text-[#646bd9] dark:text-[#969cf7]'
                  : 'bg-slate-100 dark:bg-[#1e2024] border-slate-200 dark:border-[#363a40] text-slate-600 dark:text-slate-300'
              }`}
              title="Use light natural Asian text abbreviations (u, ur, rn, tbh, ngl, hehe)"
            >
              Asian Abbr: {useAsianAbbr ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              disabled={generating || historyLoading}
              onClick={() => void runGeneration()}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#646bd9] hover:bg-[#575ec7] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Sparkles className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
              <span>
                {historyLoading
                  ? 'Reading Convo...'
                  : generating
                  ? 'Generating Mail...'
                  : 'Regenerate AI Mail'}
              </span>
            </button>
          </div>

          {/* Generated Mail Editor */}
          <div className="space-y-2.5">
            {subject && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300 px-1">
                <span className="font-semibold text-slate-900 dark:text-white">Subject idea:</span>
                <span className="truncate">{subject}</span>
                {topic && (
                  <span className="text-[11px] text-slate-400 shrink-0">· Topic: {topic}</span>
                )}
              </div>
            )}

            <textarea
              rows={8}
              value={body}
              onChange={(e) => setBody(stripHtmlAndEmojis(e.target.value))}
              placeholder={
                historyLoading
                  ? 'Loading existing Mail & latest Chat conversation...'
                  : generating
                  ? 'Writing high-quality sweet & romantic mail based on conversation...'
                  : 'Your AI-generated plain-text mail will appear here (no HTML tags, no emojis)...'
              }
              className="w-full min-h-[180px] p-4 rounded-xl bg-slate-100 dark:bg-[#1e2024] border border-slate-200 dark:border-[#363a40] text-xs sm:text-sm text-slate-900 dark:text-white leading-6 focus:outline-none focus:ring-1 focus:ring-[#646bd9]"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
              <div className="flex flex-wrap items-center gap-3">
                <span
                  className={
                    sentenceCount > 7
                      ? 'text-amber-600 dark:text-amber-400 font-semibold'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }
                >
                  Sentences: {sentenceCount}/7
                </span>
                <span
                  className={
                    questionCount >= 2
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }
                >
                  Questions: {questionCount}/2
                </span>
                <span className="text-emerald-600 dark:text-emerald-400">No Emoji: OK</span>
                <span
                  className={
                    policyCheck.isClean
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400 font-semibold'
                  }
                >
                  {policyCheck.isClean
                    ? 'No Mislead (Meetup/Number): OK'
                    : `Mislead Flagged (${policyCheck.reasons.join(' / ')})`}
                </span>
              </div>
              <span className="text-slate-400">{body.length} chars</span>
            </div>

            {!policyCheck.isClean && (
              <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-700/50 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div>
                  <p className="font-semibold">
                    Bawal mag-mislead (Meetup / Exchange Number):
                  </p>
                  <p className="text-[11px]">
                    Detected: <span className="font-mono">{policyCheck.matches.join(', ')}</span>. Remove any meetup/travel promise or off-site number exchange before sending.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Optional Chat Notice */}
          <div className="rounded-xl bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#32363c] p-3 space-y-2">
            <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                Also send short Chat Notification after Mail{' '}
                {chatLeft === 0 && (
                  <span className="text-slate-400 font-normal">(0 chat limits left)</span>
                )}
              </span>
              <input
                type="checkbox"
                disabled={chatLeft === 0}
                checked={sendChatNotice && chatLeft > 0}
                onChange={(e) => setSendChatNotice(e.target.checked)}
                className="w-4 h-4 accent-[#646bd9]"
              />
            </label>
            {sendChatNotice && chatLeft > 0 && (
              <input
                type="text"
                value={chatNotice}
                onChange={(e) => setChatNotice(stripHtmlAndEmojis(e.target.value))}
                placeholder="Short chat message letting RU know a mail was sent..."
                className="w-full min-h-[34px] px-3 rounded-lg bg-white dark:bg-[#26292e] border border-slate-200 dark:border-[#363a40] text-xs text-slate-900 dark:text-white focus:outline-none"
              />
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-[#32363c] flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#24272b]">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Attaching {selectedPhotos.length} photo{selectedPhotos.length === 1 ? '' : 's'}
            {selectedVideo ? ' + 1 video' : ''} via Vault
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 rounded-xl bg-slate-100 dark:bg-[#2e3238] text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              Close
            </button>
            <button
              type="button"
              disabled={!body.trim()}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(stripHtmlAndEmojis(body));
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                } catch {
                  // ignore clipboard error
                }
              }}
              className="min-h-[40px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 disabled:opacity-50 text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy Mail'}</span>
            </button>
            <button
              type="button"
              disabled={
                !MAIL_SENDING_ENABLED ||
                !body.trim() ||
                !policyCheck.isClean ||
                !isFollowUpValid ||
                sending ||
                generating
              }
              onClick={() => void handleSend()}
              className="min-h-[40px] px-5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2"
            >
              <Send className="w-4 h-4" />
              <span>
                {!MAIL_SENDING_ENABLED
                  ? 'Mail Sending Disabled'
                  : sending
                  ? 'Sending Mail...'
                  : `Send Mail (${allAttachments.length} media)`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
