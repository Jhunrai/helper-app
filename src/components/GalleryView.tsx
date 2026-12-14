import React, {useMemo, useState} from 'react';
import {Film, FolderOpen, Mic, RefreshCw, Send} from 'lucide-react';
import {AssignedProfile, Conversation, MediaAsset} from '../types';
import {SafeImage} from './SafeImage';

interface GalleryViewProps {
  mediaAssets: MediaAsset[];
  profiles: AssignedProfile[];
  conversations: Conversation[];
  mediaLoading?: boolean;
  onSyncMediaAll?: () => void;
  onSyncProfileMedia?: (tuId: string) => void;
  onSendAssetToChat: (conversationId: string, asset: MediaAsset) => void;
}

export const GalleryView: React.FC<GalleryViewProps> = ({
  mediaAssets,
  profiles,
  conversations,
  mediaLoading = false,
  onSyncMediaAll,
  onSyncProfileMedia,
  onSendAssetToChat,
}) => {
  const [selectedProfileId, setSelectedProfileId] = useState<string>('all');
  const [selectedAlbum, setSelectedAlbum] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<'all' | 'photo' | 'video' | 'audio'>('all');
  const [selectedAsset, setSelectedAsset] = useState<MediaAsset | null>(null);

  const profileScopedAssets = useMemo(
    () =>
      selectedProfileId === 'all'
        ? mediaAssets
        : mediaAssets.filter((item) => item.profileId === selectedProfileId),
    [mediaAssets, selectedProfileId]
  );

  const availableAlbums = useMemo(() => {
    const names = Array.from(
      new Set(profileScopedAssets.map((item) => item.album || 'All Photos').filter(Boolean))
    );
    return names.sort((a, b) => a.localeCompare(b));
  }, [profileScopedAssets]);

  const filtered = useMemo(
    () =>
      profileScopedAssets.filter((item) => {
        if (typeFilter !== 'all' && item.type !== typeFilter) return false;
        if (selectedAlbum !== 'ALL' && (item.album || 'All Photos') !== selectedAlbum) {
          return false;
        }
        return true;
      }),
    [profileScopedAssets, typeFilter, selectedAlbum]
  );

  const getProfileName = (id: string) =>
    profiles.find((p) => p.id === id)?.name || `TU #${id}`;

  const countForProfile = (tuId: string) =>
    mediaAssets.filter((m) => m.profileId === tuId).length;

  const matchingConversations = selectedAsset
    ? conversations.filter(
        (c) => c.profileId === selectedAsset.profileId && c.channel !== 'mail'
      )
    : [];

  const handleFetchAction = () => {
    if (selectedProfileId !== 'all' && onSyncProfileMedia) {
      onSyncProfileMedia(selectedProfileId);
    } else if (onSyncMediaAll) {
      onSyncMediaAll();
    }
  };

  return (
    <div className="flex-1 overflow-y-auto pb-24 lg:pb-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-white">
              Media Vault & Albums ({filtered.length} files)
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Browse all synced photos, videos, and audio organized per TU profile and album
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {(onSyncMediaAll || onSyncProfileMedia) && (
              <button
                type="button"
                disabled={mediaLoading}
                onClick={handleFetchAction}
                className="min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${mediaLoading ? 'animate-spin' : ''}`} />
                <span>
                  {mediaLoading
                    ? 'Fetching All...'
                    : selectedProfileId !== 'all'
                    ? `Fetch ${getProfileName(selectedProfileId)} Media`
                    : 'Fetch All TU Media'}
                </span>
              </button>
            )}
            <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 dark:bg-[#24272b] border border-transparent dark:border-[#32363c] rounded-xl flex-1 sm:flex-initial">
              {(
                [
                  {key: 'all', label: 'All'},
                  {key: 'photo', label: 'Photo'},
                  {key: 'video', label: 'Video'},
                  {key: 'audio', label: 'Audio'},
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setTypeFilter(tab.key)}
                  className={`min-h-[40px] px-3 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                    typeFilter === tab.key
                      ? 'bg-white dark:bg-[#31353b] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Per-TU Profile Tabs */}
        {profiles.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => {
                setSelectedProfileId('all');
                setSelectedAlbum('ALL');
              }}
              className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors ${
                selectedProfileId === 'all'
                  ? 'bg-[#646bd9] border-[#646bd9] text-white'
                  : 'bg-white dark:bg-[#24272b] border-slate-200 dark:border-[#32363c] text-slate-700 dark:text-slate-300'
              }`}
            >
              All TUs ({mediaAssets.length})
            </button>
            {profiles.map((prof) => (
              <button
                key={prof.id}
                type="button"
                onClick={() => {
                  setSelectedProfileId(prof.id);
                  setSelectedAlbum('ALL');
                }}
                className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors inline-flex items-center gap-1.5 ${
                  selectedProfileId === prof.id
                    ? 'bg-[#646bd9] border-[#646bd9] text-white'
                    : 'bg-white dark:bg-[#24272b] border-slate-200 dark:border-[#32363c] text-slate-700 dark:text-slate-300'
                }`}
              >
                <span>{prof.name}</span>
                <span className="font-mono text-[10px] opacity-80">
                  ({countForProfile(prof.id)})
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Album Filter Bar (matching Helper App Albums sidebar) */}
        {availableAlbums.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1 shrink-0">
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Albums:</span>
            </span>
            <button
              type="button"
              onClick={() => setSelectedAlbum('ALL')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap border ${
                selectedAlbum === 'ALL'
                  ? 'bg-slate-900 border-slate-900 text-white dark:bg-slate-100 dark:border-slate-100 dark:text-slate-900'
                  : 'bg-white dark:bg-[#24272b] border-slate-200 dark:border-[#32363c] text-slate-600 dark:text-slate-300'
              }`}
            >
              All Albums ({profileScopedAssets.length})
            </button>
            {availableAlbums.map((alb) => (
              <button
                key={alb}
                type="button"
                onClick={() => setSelectedAlbum(alb)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap border ${
                  selectedAlbum === alb
                    ? 'bg-slate-900 border-slate-900 text-white dark:bg-slate-100 dark:border-slate-100 dark:text-slate-900'
                    : 'bg-white dark:bg-[#24272b] border-slate-200 dark:border-[#32363c] text-slate-600 dark:text-slate-300'
                }`}
              >
                {alb}
              </button>
            ))}
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-[#363a40] p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              No media loaded for this TU / album yet.
            </p>
            {(onSyncProfileMedia || onSyncMediaAll) && (
              <button
                type="button"
                disabled={mediaLoading}
                onClick={handleFetchAction}
                className="min-h-[38px] px-4 rounded-xl bg-[#646bd9] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${mediaLoading ? 'animate-spin' : ''}`} />
                <span>Fetch Media Now</span>
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
            {filtered.map((item) => (
              <button
                key={`${item.profileId}-${item.type}-${item.id}`}
                type="button"
                onClick={() => setSelectedAsset(item)}
                className="text-left rounded-xl overflow-hidden bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#32363c] hover:border-[#646bd9] transition-colors flex flex-col"
              >
                <div className="aspect-square w-full bg-slate-100 dark:bg-[#1e2024] flex items-center justify-center overflow-hidden">
                  {item.url ? (
                    <SafeImage src={item.url} alt={item.title} />
                  ) : item.type === 'audio' ? (
                    <Mic className="w-7 h-7 text-slate-400" />
                  ) : (
                    <Film className="w-7 h-7 text-slate-400" />
                  )}
                </div>
                <div className="p-2.5 space-y-0.5">
                  <h2 className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {item.title}
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {getProfileName(item.profileId)} · {item.album}
                  </p>
                  <div className="pt-0.5 flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    <span className="truncate">{item.durationOrSize}</span>
                    {item.price !== undefined && (
                      <span className="font-semibold text-[#646bd9] dark:text-[#848bf0]">
                        ${item.price}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Dispatch Bottom Sheet */}
      {selectedAsset && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setSelectedAsset(null)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#24272b] border-t sm:border border-slate-200 dark:border-[#363a40] p-5 pb-safe space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-600 rounded-full mx-auto sm:hidden" />

            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Send "{selectedAsset.title}"
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Choose a {getProfileName(selectedAsset.profileId)} chat thread
              </p>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto">
              {matchingConversations.map((conv) => (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => {
                    onSendAssetToChat(conv.id, selectedAsset);
                    setSelectedAsset(null);
                  }}
                  className="w-full min-h-[52px] px-4 rounded-xl bg-slate-50 dark:bg-[#1e2024] hover:bg-slate-100 dark:hover:bg-[#2d3138] border border-transparent dark:border-[#32363c] flex items-center justify-between text-left"
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      {conv.clientName}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {conv.clientTier} · {conv.lastMessageTime}
                    </div>
                  </div>
                  <Send className="w-4 h-4 text-[#646bd9] dark:text-[#848bf0] shrink-0" />
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setSelectedAsset(null)}
              className="w-full min-h-[44px] rounded-xl bg-slate-100 dark:bg-[#2d3138] text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
