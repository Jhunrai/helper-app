import React, {useEffect, useMemo, useRef, useState} from 'react';
import {User} from 'firebase/auth';
import {
  AlertTriangle,
  Calendar,
  Check,
  Clock,
  CloudDownload,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Link2,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import {AssignedProfile, EndorsementSheetRow, FollowUpReportRow} from '../types';
import {
  buildEndorsementRowsFromReport,
  detectShiftFromMs,
  exportEndorsementCsv,
  exportEndorsementTsv,
  formatDateLongLabel,
  formatTuSid,
  mergeEndorsementRows,
  parseDateLabelToMs,
  parseEndorsementCsv,
} from '../utils/endorsementSheet';
import {
  getGoogleAccessToken,
  googleSignIn,
  googleSignOut,
  initGoogleAuth,
} from '../utils/googleAuth';
import {
  appendMissingRowsToGoogleSheet,
  createEndorsementGoogleSheet,
  createGoogleSheetTab,
  extractSpreadsheetId,
  fetchSpreadsheetMetadata,
  GoogleSpreadsheetMeta,
  readEndorsementTabFromGoogleSheet,
  writeFullTabToGoogleSheet,
} from '../utils/googleSheetsApi';
import {GoogleSignInButton} from './GoogleSignInButton';

interface FollowUpReportModalProps {
  open: boolean;
  rows: FollowUpReportRow[];
  profiles: AssignedProfile[];
  operatorName?: string;
  loading: boolean;
  fetchingSite?: boolean;
  isLiveMode?: boolean;
  error: string | null;
  onClose: () => void;
  onFetchFromSite?: () => void;
  onRefreshSummaries: () => void;
  onOpenConversation: (conversationId: string) => void;
}

type ReportViewTab = 'nakausap' | 'for_follow_up' | 'endorsement';
type FollowUpScopeFilter = 'all' | 'within_3' | 'over_3';

const STORAGE_ENDORSEMENT_ROWS = 'ha_endorsement_sheet_rows_v1';
const STORAGE_GSHEET_URL = 'ha_gsheet_url_v1';
const STORAGE_GSHEET_TAB = 'ha_gsheet_tab_v1';
const PAID_CONTENT_OPTIONS = ['None', 'Photo', 'Video', 'EP', 'MAIL'] as const;
const HOW_MANY_OPTIONS = ['None', '1', '2', '3', '4', '5', '6 and up'] as const;
const SHIFT_OPTIONS = ['12-8 shift', '8-4 shift', '4-12 shift'] as const;
const FOLLOW_STATUS_OPTIONS = [
  '',
  'Done',
  'Blocked by RU',
  'No User',
  'DELETED ACCOUNT',
  'Shared profile',
] as const;

type PendingGoogleAction =
  | {
      type: 'create_sheet';
      title: string;
      tabTitle: string;
      rowCount: number;
    }
  | {
      type: 'create_tab';
      spreadsheetTitle: string;
      tabTitle: string;
    }
  | {
      type: 'append_rows';
      spreadsheetTitle: string;
      tabTitle: string;
      candidateCount: number;
    }
  | {
      type: 'overwrite_tab';
      spreadsheetTitle: string;
      tabTitle: string;
      rowCount: number;
    };

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeHtml(value: string | number): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], {type: mimeType});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getFollowUpBadge(row: FollowUpReportRow): {label: string; className: string} {
  if (row.ruResponded) {
    return {
      label: 'RU Replied',
      className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    };
  }
  if (row.exceededThreeFollowUps) {
    return {
      label: `Over 3 FUP (${row.chatFollowUpCount}) · No Response`,
      className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30',
    };
  }
  if (row.forFollowUp && row.chatFollowUpCount > 0) {
    return {
      label: `For Follow Up (${row.chatFollowUpCount}/3 Chat)`,
      className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    };
  }
  if (row.forFollowUp) {
    return {
      label: 'For Follow Up (0/3 · Awaiting)',
      className: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
    };
  }
  return {
    label: row.channel === 'mail' ? 'Mail' : 'Active',
    className: 'bg-slate-200/80 dark:bg-[#31353b] text-slate-700 dark:text-slate-300',
  };
}

export const FollowUpReportModal: React.FC<FollowUpReportModalProps> = ({
  open,
  rows,
  profiles,
  operatorName = '',
  loading,
  fetchingSite = false,
  isLiveMode = false,
  error,
  onClose,
  onFetchFromSite,
  onRefreshSummaries,
  onOpenConversation,
}) => {
  const [viewTab, setViewTab] = useState<ReportViewTab>('nakausap');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'NEW' | 'OLD'>('all');
  const [followUpScope, setFollowUpScope] = useState<FollowUpScopeFilter>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [tuFilter, setTuFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>('all');
  const [copied, setCopied] = useState(false);

  // Endorsement Sheet state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [sheetOperator, setSheetOperator] = useState<string>(operatorName || 'Shared Profile');
  const [sheetShiftOverride, setSheetShiftOverride] = useState<string>('auto');
  const [twoWayOnly, setTwoWayOnly] = useState<boolean>(true);
  const [sheetDateFilter, setSheetDateFilter] = useState<string>('all');
  const [sheetSearch, setSheetSearch] = useState<string>('');
  const [sheetRowsLimit, setSheetRowsLimit] = useState<number>(150);
  const [sheetStatusMsg, setSheetStatusMsg] = useState<string | null>(null);
  const [loadingSample, setLoadingSample] = useState(false);
  const [importedSheetRows, setImportedSheetRows] = useState<EndorsementSheetRow[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_ENDORSEMENT_ROWS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as EndorsementSheetRow[];
      }
    } catch {
      // ignore corrupted storage
    }
    return [];
  });

  // Google Sheets OAuth & Live Sync state
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [googleToken, setGoogleToken] = useState<string | null>(() => getGoogleAccessToken());
  const [googleNeedsAuth, setGoogleNeedsAuth] = useState<boolean>(() => !getGoogleAccessToken());
  const [googleAuthBusy, setGoogleAuthBusy] = useState(false);
  const [gsheetInput, setGsheetInput] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_GSHEET_URL) || '';
    } catch {
      return '';
    }
  });
  const [gsheetMeta, setGsheetMeta] = useState<GoogleSpreadsheetMeta | null>(null);
  const [gsheetTab, setGsheetTab] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_GSHEET_TAB) || '';
    } catch {
      return '';
    }
  });
  const [gsheetBusy, setGsheetBusy] = useState(false);
  const [gsheetError, setGsheetError] = useState<string | null>(null);
  const [gsheetLastSync, setGsheetLastSync] = useState<string | null>(null);
  const [newSheetTitle, setNewSheetTitle] = useState<string>('ENDORSEMENT SHEET - LIVE');
  const [newTabTitle, setNewTabTitle] = useState<string>('Live Endorsement');
  const [pendingGoogleConfirm, setPendingGoogleConfirm] =
    useState<PendingGoogleAction | null>(null);

  useEffect(() => {
    const unsub = initGoogleAuth(
      (user, token) => {
        setGoogleUser(user);
        setGoogleToken(token);
        setGoogleNeedsAuth(false);
      },
      (user) => {
        setGoogleUser(user);
        setGoogleToken(null);
        setGoogleNeedsAuth(true);
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (operatorName && (!sheetOperator || sheetOperator === 'Shared Profile')) {
      setSheetOperator(operatorName);
    }
  }, [operatorName, sheetOperator]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_ENDORSEMENT_ROWS, JSON.stringify(importedSheetRows));
    } catch {
      // ignore storage quota errors
    }
  }, [importedSheetRows]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_GSHEET_URL, gsheetInput);
    } catch {
      // ignore
    }
  }, [gsheetInput]);

  useEffect(() => {
    try {
      if (gsheetTab) localStorage.setItem(STORAGE_GSHEET_TAB, gsheetTab);
    } catch {
      // ignore
    }
  }, [gsheetTab]);

  const todayYmd = useMemo(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }, []);

  const availableDates = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) {
      if (r.contactDate) set.add(r.contactDate);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [rows]);

  const baseFilteredRows = useMemo(() => {
    return rows.filter((row) => {
      if (categoryFilter !== 'all' && row.category !== categoryFilter) return false;
      if (statusFilter === 'online' && !row.isOnline) return false;
      if (statusFilter === 'offline' && row.isOnline) return false;
      if (tuFilter !== 'all' && row.tuId !== tuFilter) return false;
      if (dateFilter === 'today') {
        if (row.contactDate !== todayYmd) return false;
      } else if (dateFilter !== 'all' && row.contactDate !== dateFilter) {
        return false;
      }
      return true;
    });
  }, [rows, categoryFilter, statusFilter, tuFilter, dateFilter, todayYmd]);

  const forFollowUpRows = useMemo(() => {
    return baseFilteredRows.filter((r) => {
      if (!r.forFollowUp) return false;
      if (followUpScope === 'over_3') return r.exceededThreeFollowUps;
      if (followUpScope === 'within_3') return !r.exceededThreeFollowUps;
      return true;
    });
  }, [baseFilteredRows, followUpScope]);

  const displayedRows = viewTab === 'for_follow_up' ? forFollowUpRows : baseFilteredRows;

  const newRows = useMemo(
    () => displayedRows.filter((r) => r.category === 'NEW'),
    [displayedRows]
  );
  const oldRows = useMemo(
    () => displayedRows.filter((r) => r.category === 'OLD'),
    [displayedRows]
  );
  const overThreeCount = useMemo(
    () => baseFilteredRows.filter((r) => r.forFollowUp && r.exceededThreeFollowUps).length,
    [baseFilteredRows]
  );
  const totalForFollowUpCount = useMemo(
    () => baseFilteredRows.filter((r) => r.forFollowUp).length,
    [baseFilteredRows]
  );

  const uniqueTuCount = useMemo(() => {
    return new Set(displayedRows.map((r) => r.tuId).filter(Boolean)).size;
  }, [displayedRows]);

  const liveEndorsementRows = useMemo(
    () =>
      buildEndorsementRowsFromReport(baseFilteredRows, {
        operatorName: sheetOperator,
        shiftOverride: sheetShiftOverride,
        twoWayOnly,
      }),
    [baseFilteredRows, sheetOperator, sheetShiftOverride, twoWayOnly]
  );

  const endorsementRows = useMemo(() => {
    if (importedSheetRows.length === 0) {
      return liveEndorsementRows;
    }
    return mergeEndorsementRows(importedSheetRows, liveEndorsementRows).rows;
  }, [importedSheetRows, liveEndorsementRows]);

  const endorsementDates = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of endorsementRows) {
      if (r.dateLabel && !map.has(r.dateLabel)) {
        map.set(r.dateLabel, parseDateLabelToMs(r.dateLabel));
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([label]) => label);
  }, [endorsementRows]);

  const filteredEndorsementRows = useMemo(() => {
    const q = sheetSearch.trim().toLowerCase();
    return endorsementRows.filter((r) => {
      if (tuFilter !== 'all' && r.tuId !== tuFilter) return false;
      if (sheetDateFilter !== 'all' && r.dateLabel !== sheetDateFilter) return false;
      if (categoryFilter === 'NEW' && !r.newRuId) return false;
      if (categoryFilter === 'OLD' && !r.oldRuId) return false;
      if (q) {
        const hay = `${r.dateLabel} ${r.operator} ${r.notes} ${r.tuSid} ${r.ruName} ${r.oldRuId} ${r.newRuId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [endorsementRows, tuFilter, sheetDateFilter, categoryFilter, sheetSearch]);

  const visibleEndorsementRows = useMemo(
    () => filteredEndorsementRows.slice(0, sheetRowsLimit),
    [filteredEndorsementRows, sheetRowsLimit]
  );

  if (!open) return null;

  const dateSlug = todayYmd;

  const ensureWorkingSheetRows = (): EndorsementSheetRow[] => {
    if (importedSheetRows.length > 0) return importedSheetRows;
    return liveEndorsementRows.map((r) => ({...r}));
  };

  const handleUpdateEndorsementField = (
    rowId: string,
    patch: Partial<EndorsementSheetRow>
  ) => {
    setImportedSheetRows((prev) => {
      const base = prev.length > 0 ? prev : mergeEndorsementRows([], liveEndorsementRows).rows;
      const exists = base.some((r) => r.id === rowId);
      if (!exists) {
        const fromLive = liveEndorsementRows.find((r) => r.id === rowId);
        if (!fromLive) return base;
        return [{...fromLive, ...patch}, ...base];
      }
      return base.map((r) => (r.id === rowId ? {...r, ...patch} : r));
    });
  };

  const handleDeleteEndorsementRow = (rowId: string) => {
    setImportedSheetRows((prev) => {
      const base = prev.length > 0 ? prev : liveEndorsementRows;
      return base.filter((r) => r.id !== rowId);
    });
  };

  const handleAddManualEndorsementRow = () => {
    const firstProf =
      profiles.find((p) => p.id === tuFilter) || profiles[0];
    const nowMs = Date.now();
    const newRow: EndorsementSheetRow = {
      id: `manual-${nowMs}`,
      dateLabel:
        sheetDateFilter !== 'all'
          ? sheetDateFilter
          : formatDateLongLabel(todayYmd, nowMs),
      operator: sheetOperator.trim() || 'Shared Profile',
      notes: '',
      shift:
        sheetShiftOverride !== 'auto'
          ? sheetShiftOverride
          : detectShiftFromMs(nowMs),
      tuSid: firstProf ? formatTuSid(firstProf.id, firstProf.name) : '',
      tuId: firstProf?.id || '',
      ruName: '',
      oldRuId: '',
      newRuId: '',
      paidContent: 'None',
      howManySent: 'None',
      amFollow: '',
      midFollow: '',
      gyFollow: '',
      source: 'sheet',
    };
    setImportedSheetRows((prev) => [newRow, ...(prev.length > 0 ? prev : ensureWorkingSheetRows())]);
    setSheetStatusMsg('Added a blank Endorsement row at the top.');
  };

  const handleImportCsvText = (csvText: string, label: string) => {
    const parsed = parseEndorsementCsv(csvText);
    if (parsed.length === 0) {
      setSheetStatusMsg(`No valid Endorsement rows found in ${label}.`);
      return;
    }
    const merged = mergeEndorsementRows(parsed, liveEndorsementRows);
    setImportedSheetRows(merged.rows);
    const latestDate = merged.rows[0]?.dateLabel;
    if (latestDate) setSheetDateFilter(latestDate);
    setSheetStatusMsg(
      `Loaded ${parsed.length} rows from ${label} · Auto-updated ${merged.updatedCount} & added ${merged.addedCount} live contacts.`
    );
  };

  const handleUploadCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      handleImportCsvText(text, file.name);
    } catch {
      setSheetStatusMsg(`Could not read ${file.name}.`);
    }
  };

  const handleLoadSampleSheet = async () => {
    setLoadingSample(true);
    setSheetStatusMsg(null);
    try {
      const res = await fetch('/assets/aistudio/ENDORSEMENT_SHEET_-_PAIR_-_117_67cb7627');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      handleImportCsvText(text, 'PAIR-117 Sample Sheet');
    } catch {
      setSheetStatusMsg('Failed to load sample sheet file.');
    } finally {
      setLoadingSample(false);
    }
  };

  const handleAutoMergeLive = () => {
    const base = importedSheetRows.length > 0 ? importedSheetRows : [];
    const merged = mergeEndorsementRows(base, liveEndorsementRows);
    setImportedSheetRows(merged.rows);
    setSheetStatusMsg(
      `Synced with live TU data: ${merged.updatedCount} updated, ${merged.addedCount} added.`
    );
  };

  const handleResetSheetToLive = () => {
    setImportedSheetRows([]);
    setSheetDateFilter('all');
    setSheetStatusMsg('Cleared imported CSV rows; showing auto-generated live Endorsement rows.');
  };

  const handleCopyEndorsementTsv = async () => {
    const tsv = exportEndorsementTsv(filteredEndorsementRows);
    if (!tsv) return;
    try {
      await navigator.clipboard.writeText(tsv);
      setCopied(true);
      setSheetStatusMsg(
        `Copied ${filteredEndorsementRows.length} Endorsement rows (TSV) — ready to paste into Google Sheets.`
      );
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadEndorsementCsv = () => {
    const csv = exportEndorsementCsv(filteredEndorsementRows);
    triggerDownload(
      `endorsement-sheet-updated-${dateSlug}.csv`,
      csv,
      'text/csv;charset=utf-8;'
    );
  };

  const requireValidGoogleToken = (): string | null => {
    const tok = googleToken || getGoogleAccessToken();
    if (!tok) {
      setGoogleNeedsAuth(true);
      setGsheetError('Please sign in with Google first to connect Google Sheets.');
      return null;
    }
    return tok;
  };

  const handleGoogleLoginClick = async () => {
    setGoogleAuthBusy(true);
    setGsheetError(null);
    try {
      const res = await googleSignIn();
      setGoogleUser(res.user);
      setGoogleToken(res.accessToken);
      setGoogleNeedsAuth(false);
      setSheetStatusMsg(
        `Connected Google account: ${res.user.email || res.user.displayName || 'Signed in'}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      setGsheetError(msg);
    } finally {
      setGoogleAuthBusy(false);
    }
  };

  const handleGoogleLogoutClick = async () => {
    await googleSignOut();
    setGoogleUser(null);
    setGoogleToken(null);
    setGoogleNeedsAuth(true);
    setGsheetMeta(null);
    setSheetStatusMsg('Signed out from Google Sheets.');
  };

  const handleApiError = (err: unknown) => {
    const status = (err as {status?: number})?.status;
    if (status === 401) {
      setGoogleToken(null);
      setGoogleNeedsAuth(true);
      setGsheetError('Google session expired. Please sign in with Google again.');
      return;
    }
    const msg = err instanceof Error ? err.message : 'Google Sheets request failed.';
    setGsheetError(msg);
  };

  const pullTabRows = async (
    spreadsheetId: string,
    tabTitle: string,
    token: string,
    label?: string
  ) => {
    const result = await readEndorsementTabFromGoogleSheet(spreadsheetId, tabTitle, token);
    const merged = mergeEndorsementRows(result.rows, liveEndorsementRows);
    setImportedSheetRows(merged.rows);
    const latestDate = merged.rows[0]?.dateLabel;
    if (latestDate) setSheetDateFilter(latestDate);
    const timeStr = new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
    setGsheetLastSync(timeStr);
    setSheetStatusMsg(
      `Pulled ${result.rows.length} rows from "${tabTitle}"${
        label ? ` (${label})` : ''
      } · Merged ${merged.updatedCount} updated & ${merged.addedCount} live entries.`
    );
  };

  const handleConnectAndPullSheet = async (overrideTabTitle?: string) => {
    const token = requireValidGoogleToken();
    if (!token) return;
    const spreadsheetId = extractSpreadsheetId(gsheetInput);
    if (!spreadsheetId) {
      setGsheetError('Paste a valid Google Sheets URL or Spreadsheet ID first.');
      return;
    }
    setGsheetBusy(true);
    setGsheetError(null);
    try {
      const meta = await fetchSpreadsheetMetadata(spreadsheetId, token);
      setGsheetMeta(meta);
      const chosenTab =
        overrideTabTitle && meta.sheets.some((s) => s.title === overrideTabTitle)
          ? overrideTabTitle
          : gsheetTab && meta.sheets.some((s) => s.title === gsheetTab)
          ? gsheetTab
          : meta.sheets[0]?.title || '';
      setGsheetTab(chosenTab);
      if (chosenTab) {
        await pullTabRows(meta.spreadsheetId, chosenTab, token, meta.title);
      }
    } catch (err) {
      handleApiError(err);
    } finally {
      setGsheetBusy(false);
    }
  };

  const handleSwitchGoogleTab = async (nextTab: string) => {
    setGsheetTab(nextTab);
    if (!gsheetMeta || !nextTab) return;
    const token = requireValidGoogleToken();
    if (!token) return;
    setGsheetBusy(true);
    setGsheetError(null);
    try {
      await pullTabRows(gsheetMeta.spreadsheetId, nextTab, token, gsheetMeta.title);
    } catch (err) {
      handleApiError(err);
    } finally {
      setGsheetBusy(false);
    }
  };

  const handleCopySheetShareLink = async () => {
    if (!gsheetMeta?.spreadsheetUrl) return;
    try {
      await navigator.clipboard.writeText(gsheetMeta.spreadsheetUrl);
      setSheetStatusMsg('Copied Google Sheet link — share it with other shifts so they can view/update live!');
    } catch {
      // ignore clipboard errors
    }
  };

  const executeConfirmedGoogleAction = async () => {
    const action = pendingGoogleConfirm;
    setPendingGoogleConfirm(null);
    if (!action) return;

    const token = requireValidGoogleToken();
    if (!token) return;

    setGsheetBusy(true);
    setGsheetError(null);
    try {
      if (action.type === 'create_sheet') {
        const created = await createEndorsementGoogleSheet(
          action.title,
          action.tabTitle,
          filteredEndorsementRows,
          token
        );
        setGsheetMeta(created.meta);
        setGsheetInput(created.meta.spreadsheetUrl);
        setGsheetTab(created.tabTitle);
        setGsheetLastSync(
          new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})
        );
        setSheetStatusMsg(
          `Created Google Sheet "${created.meta.title}" (${created.tabTitle}) with ${created.writtenRows} rows. Share the link with your shifts!`
        );
      } else if (action.type === 'create_tab') {
        if (!gsheetMeta) return;
        const createdTab = await createGoogleSheetTab(
          gsheetMeta.spreadsheetId,
          action.tabTitle,
          token
        );
        const updatedMeta: GoogleSpreadsheetMeta = {
          ...gsheetMeta,
          sheets: [...gsheetMeta.sheets, createdTab],
        };
        setGsheetMeta(updatedMeta);
        setGsheetTab(createdTab.title);
        setSheetStatusMsg(`Added new tab "${createdTab.title}" to "${gsheetMeta.title}".`);
      } else if (action.type === 'append_rows') {
        if (!gsheetMeta) return;
        const tabObj = gsheetMeta.sheets.find((s) => s.title === action.tabTitle);
        if (!tabObj) throw new Error(`Tab "${action.tabTitle}" not found.`);
        const res = await appendMissingRowsToGoogleSheet(
          gsheetMeta.spreadsheetId,
          tabObj,
          liveEndorsementRows.length > 0 ? liveEndorsementRows : filteredEndorsementRows,
          token
        );
        const merged = mergeEndorsementRows(res.rows, liveEndorsementRows);
        setImportedSheetRows(merged.rows);
        setGsheetLastSync(
          new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})
        );
        setSheetStatusMsg(
          res.appendedCount > 0
            ? `Appended ${res.appendedCount} new live rows into "${action.tabTitle}" (all other shifts' rows preserved).`
            : `Sheet "${action.tabTitle}" is already up to date with all live rows!`
        );
      } else if (action.type === 'overwrite_tab') {
        if (!gsheetMeta) return;
        const tabObj = gsheetMeta.sheets.find((s) => s.title === action.tabTitle);
        if (!tabObj) throw new Error(`Tab "${action.tabTitle}" not found.`);
        const res = await writeFullTabToGoogleSheet(
          gsheetMeta.spreadsheetId,
          tabObj,
          filteredEndorsementRows,
          token
        );
        setGsheetLastSync(
          new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})
        );
        setSheetStatusMsg(
          `Synced ${res.writtenRows} rows directly to tab "${action.tabTitle}" in "${gsheetMeta.title}".`
        );
      }
    } catch (err) {
      handleApiError(err);
    } finally {
      setGsheetBusy(false);
    }
  };

  const handleDownloadCsv = () => {
    if (viewTab === 'endorsement') {
      handleDownloadEndorsementCsv();
      return;
    }
    const ordered = [...newRows, ...oldRows];
    const headers = [
      'RU Type',
      'Status',
      'Date',
      'Date & Time',
      'TU Name',
      'TU ID',
      'RU Number',
      'RU Name',
      'Chat Limit Left',
      'Mail Credit Left',
      'Chat Follow-Up Count',
      'Follow-Up Status',
      'Source',
      'Channel',
      'Messages Count',
      'Chat History Summary',
      'Last Follow-Up Sent',
    ];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...ordered.map((r) => {
        const badge = getFollowUpBadge(r);
        return [
          r.category === 'NEW' ? 'NEW RU' : 'OLD RU',
          r.isOnline ? 'Online' : 'Offline',
          r.contactDate || r.followedUpAt,
          r.contactDateTime,
          r.tuName,
          r.tuId,
          r.ruNumber,
          r.ruName,
          `${r.chatLimitsLeft}/10`,
          `${r.mailLimitsLeft}/2`,
          r.chatFollowUpCount,
          badge.label,
          r.source,
          r.channel,
          r.messagesCount,
          r.summary,
          r.lastReply,
        ]
          .map(escapeCsvCell)
          .join(',');
      }),
    ];
    triggerDownload(
      `tu-nakausap-followup-report-${dateSlug}.csv`,
      `\uFEFF${lines.join('\r\n')}`,
      'text/csv;charset=utf-8;'
    );
  };

  const renderHtmlRows = (list: FollowUpReportRow[]) => {
    if (list.length === 0) {
      return `<tr><td colspan="9" style="padding:14px;text-align:center;color:#64748b;">No entries in this category.</td></tr>`;
    }
    return list
      .map((r) => {
        const badge = getFollowUpBadge(r);
        return `<tr>
          <td><strong>${escapeHtml(r.contactDateTime)}</strong><br/><span style="color:${r.isOnline ? '#15803d' : '#64748b'};font-size:11px;">${r.isOnline ? 'Online' : 'Offline'}</span></td>
          <td><strong>${escapeHtml(r.tuName)}</strong><br/><span style="color:#64748b;font-size:11px;">TU: ${escapeHtml(r.tuId)}</span></td>
          <td style="font-family:monospace;">${escapeHtml(r.ruNumber)}</td>
          <td><strong>${escapeHtml(r.ruName)}</strong></td>
          <td style="font-family:monospace;">Chat: ${escapeHtml(r.chatLimitsLeft)}/10<br/>Mail: ${escapeHtml(r.mailLimitsLeft)}/2</td>
          <td>${escapeHtml(badge.label)}</td>
          <td>${escapeHtml(r.summary)}</td>
          <td>${escapeHtml(r.lastReply)}</td>
          <td style="text-align:center;font-family:monospace;">${escapeHtml(r.messagesCount)}</td>
        </tr>`;
      })
      .join('');
  };

  const handleDownloadHtml = () => {
    const generatedAt = new Date().toLocaleString();
    const titleLabel =
      viewTab === 'for_follow_up'
        ? 'For Follow Up Report (Chat · incl. Over 3 No Response)'
        : 'Nakausap Report (New & Old RU with Date)';
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(titleLabel)} (${escapeHtml(dateSlug)})</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 24px; color: #0f172a; background: #f8fafc; }
    h1 { margin: 0 0 4px; font-size: 20px; }
    .meta { color: #475569; font-size: 13px; margin-bottom: 18px; }
    .stats { display: flex; gap: 12px; margin-bottom: 22px; flex-wrap: wrap; }
    .stat { background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px 14px; min-width: 140px; }
    .stat .label { font-size: 11px; color: #64748b; text-transform: uppercase; }
    .stat .val { font-size: 18px; font-weight: 700; margin-top: 2px; }
    h2 { font-size: 15px; margin: 22px 0 8px; padding: 8px 12px; border-radius: 8px; }
    h2.new { background: #dcfce7; color: #166534; }
    h2.old { background: #e0e7ff; color: #3730a3; }
    table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; font-size: 12px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 9px 10px; text-align: left; vertical-align: top; }
    th { background: #f1f5f9; font-weight: 600; color: #334155; }
    @media print { body { background: #fff; margin: 12px; } }
  </style>
</head>
<body>
  <h1>${escapeHtml(titleLabel)}</h1>
  <div class="meta">Generated: ${escapeHtml(generatedAt)} · Total: ${displayedRows.length} contacts</div>
  <div class="stats">
    <div class="stat"><div class="label">Displayed Contacts</div><div class="val">${displayedRows.length}</div></div>
    <div class="stat"><div class="label">NEW RU</div><div class="val">${newRows.length}</div></div>
    <div class="stat"><div class="label">OLD RU</div><div class="val">${oldRows.length}</div></div>
    <div class="stat"><div class="label">For Follow Up</div><div class="val">${totalForFollowUpCount}</div></div>
    <div class="stat"><div class="label">&gt;3 FUP No Response</div><div class="val">${overThreeCount}</div></div>
    <div class="stat"><div class="label">TU Profiles</div><div class="val">${uniqueTuCount}</div></div>
  </div>
  ${
    categoryFilter !== 'OLD'
      ? `<h2 class="new">NEW RU (${newRows.length})</h2>
         <table>
           <thead><tr><th>Date &amp; Status</th><th>TU Profile</th><th>RU Number</th><th>RU Name</th><th>Limits (10/2)</th><th>Follow-Up Status</th><th>Summary</th><th>Last Message</th><th>Msgs</th></tr></thead>
           <tbody>${renderHtmlRows(newRows)}</tbody>
         </table>`
      : ''
  }
  ${
    categoryFilter !== 'NEW'
      ? `<h2 class="old">OLD RU (${oldRows.length})</h2>
         <table>
           <thead><tr><th>Date &amp; Status</th><th>TU Profile</th><th>RU Number</th><th>RU Name</th><th>Limits (10/2)</th><th>Follow-Up Status</th><th>Summary</th><th>Last Message</th><th>Msgs</th></tr></thead>
           <tbody>${renderHtmlRows(oldRows)}</tbody>
         </table>`
      : ''
  }
</body>
</html>`;
    triggerDownload(
      `tu-nakausap-followup-report-${dateSlug}.html`,
      html,
      'text/html;charset=utf-8;'
    );
  };

  const handleCopyText = async () => {
    if (viewTab === 'endorsement') {
      await handleCopyEndorsementTsv();
      return;
    }
    const formatSection = (title: string, list: FollowUpReportRow[]) => {
      if (list.length === 0) return `${title} (0)\n- None`;
      return [
        `${title} (${list.length})`,
        ...list.map((r, i) => {
          const badge = getFollowUpBadge(r);
          return `${i + 1}. [${r.contactDateTime} · ${r.isOnline ? 'Online' : 'Offline'}] TU: ${r.tuName} (${r.tuId}) | RU #: ${r.ruNumber} | Name: ${r.ruName} | Chat: ${r.chatLimitsLeft}/10 | Mail: ${r.mailLimitsLeft}/2 | ${badge.label}\n   Summary: ${r.summary}\n   Last Reply: ${r.lastReply}`;
        }),
      ].join('\n');
    };

    const header =
      viewTab === 'for_follow_up'
        ? `FOR FOLLOW UP REPORT (${dateSlug}) — Chat Follow-Ups (incl. >3 No Response)`
        : `TU NAKAUSAP REPORT (${dateSlug}) — New & Old RU with Date`;

    const blocks: string[] = [header];
    if (categoryFilter !== 'OLD') blocks.push(formatSection('NEW RU', newRows));
    if (categoryFilter !== 'NEW') blocks.push(formatSection('OLD RU', oldRows));

    try {
      await navigator.clipboard.writeText(blocks.join('\n\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const renderSection = (
    title: string,
    subtitle: string,
    badgeClass: string,
    list: FollowUpReportRow[]
  ) => (
    <section className="rounded-xl border border-slate-200 dark:border-[#32363c] bg-slate-50/70 dark:bg-[#1e2024] overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-[#32363c] flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-[#24272b]">
        <div className="flex items-center gap-2">
          <span className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase ${badgeClass}`}>
            {title}
          </span>
          <span className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</span>
        </div>
        <span className="text-xs font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200">
          {list.length} contacts
        </span>
      </div>

      {list.length === 0 ? (
        <div className="p-5 text-center text-xs text-slate-500 dark:text-slate-400">
          No talked-to contacts found in this section for the selected filters.
        </div>
      ) : (
        <div className="divide-y divide-slate-200 dark:divide-[#2e3238]">
          {list.map((row) => {
            const fupBadge = getFollowUpBadge(row);
            return (
              <div
                key={row.id}
                className={`p-3.5 hover:bg-slate-100/70 dark:hover:bg-[#252930] transition-colors space-y-2 ${
                  row.exceededThreeFollowUps ? 'bg-rose-500/[0.03]' : ''
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onOpenConversation(row.id);
                          onClose();
                        }}
                        className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white hover:text-[#646bd9] dark:hover:text-[#8d94f5] text-left"
                      >
                        {row.ruName}
                      </button>
                      <span className="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-[#31353b] text-slate-700 dark:text-slate-200">
                        RU #{row.ruNumber}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded inline-flex items-center gap-1 ${
                          row.isOnline
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-200/80 dark:bg-[#31353b] text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            row.isOnline ? 'bg-emerald-500' : 'bg-slate-400'
                          }`}
                        />
                        <span>{row.isOnline ? 'Online' : 'Offline'}</span>
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded inline-flex items-center gap-1 ${fupBadge.className}`}
                      >
                        {row.exceededThreeFollowUps && <AlertTriangle className="w-3 h-3" />}
                        <span>{fupBadge.label}</span>
                      </span>
                      <span className="text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-[#646bd9]/10 text-[#646bd9] dark:text-[#969cf7]">
                        Chat {row.chatLimitsLeft}/10 · Mail {row.mailLimitsLeft}/2
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        TU: <strong className="text-slate-700 dark:text-slate-200">{row.tuName}</strong>{' '}
                        <span className="font-mono">({row.tuId})</span>
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                    <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200 font-semibold">
                      <Calendar className="w-3 h-3 text-[#646bd9]" />
                      {row.contactDateTime}
                    </span>
                    <span>·</span>
                    <span>{row.source}</span>
                    <span>·</span>
                    <span>{row.messagesCount} msgs</span>
                  </div>
                </div>

                <div className="rounded-lg bg-white dark:bg-[#24272b] border border-slate-200/80 dark:border-[#32363c] px-3 py-2 space-y-1">
                  <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                    <span className="font-semibold text-[#646bd9] dark:text-[#969cf7] mr-1">
                      Summary:
                    </span>
                    {row.summary}
                  </p>
                  {row.lastReply && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      <span className="font-medium">Last chat sent:</span> {row.lastReply}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${
          viewTab === 'endorsement' ? 'sm:max-w-[95vw]' : 'sm:max-w-5xl'
        } max-h-[92dvh] rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#24272b] border-t sm:border border-slate-200 dark:border-[#373b42] shadow-2xl flex flex-col overflow-hidden pb-safe`}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#32363c] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#646bd9]/15 text-[#646bd9] dark:text-[#969cf7] flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                TU Nakausap &amp; Follow-Up Report (New &amp; Old RU)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Mga nakausap lang ni TU with date · 3 chat follow-ups &amp; &gt;3 no-response included in For Follow Up
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isLiveMode && onFetchFromSite && (
              <button
                type="button"
                disabled={fetchingSite}
                onClick={onFetchFromSite}
                className="min-h-[36px] px-3 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                {fetchingSite ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CloudDownload className="w-3.5 h-3.5" />
                )}
                <span>{fetchingSite ? 'Fetching Site...' : 'Fetch Nakausap'}</span>
              </button>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={onRefreshSummaries}
              className="min-h-[36px] px-3 rounded-xl bg-[#646bd9] hover:bg-[#575ec7] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              {loading ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{loading ? 'Summarizing...' : 'AI Summarize'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadCsv}
              disabled={
                viewTab === 'endorsement'
                  ? filteredEndorsementRows.length === 0
                  : displayedRows.length === 0
              }
              className="min-h-[36px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadHtml}
              disabled={displayedRows.length === 0}
              className="min-h-[36px] px-3 rounded-xl bg-slate-100 dark:bg-[#2e3238] hover:bg-slate-200 dark:hover:bg-[#383d44] disabled:opacity-40 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>HTML</span>
            </button>
            <button
              type="button"
              onClick={handleCopyText}
              disabled={
                viewTab === 'endorsement'
                  ? filteredEndorsementRows.length === 0
                  : displayedRows.length === 0
              }
              className="min-h-[36px] px-2.5 rounded-xl bg-slate-100 dark:bg-[#2e3238] hover:bg-slate-200 dark:hover:bg-[#383d44] disabled:opacity-40 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Follow-Up Report"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#31353b]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Report View Switch + Stats */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-[#32363c] bg-slate-50/80 dark:bg-[#1e2024] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl bg-slate-200/80 dark:bg-[#2b2e33] p-1 text-xs">
              <button
                type="button"
                onClick={() => setViewTab('nakausap')}
                className={`px-3 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  viewTab === 'nakausap'
                    ? 'bg-white dark:bg-[#3a3f47] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5 text-[#646bd9]" />
                <span>Nakausap List ({baseFilteredRows.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setViewTab('for_follow_up')}
                className={`px-3 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  viewTab === 'for_follow_up'
                    ? 'bg-white dark:bg-[#3a3f47] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Clock className="w-3.5 h-3.5 text-amber-500" />
                <span>For Follow Up ({totalForFollowUpCount})</span>
                {overThreeCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-600 dark:text-rose-300 text-[10px] font-mono">
                    {overThreeCount} &gt;3 FUP
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setViewTab('endorsement')}
                className={`px-3 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  viewTab === 'endorsement'
                    ? 'bg-white dark:bg-[#3a3f47] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Table2 className="w-3.5 h-3.5 text-emerald-500" />
                <span>Endorsement Sheet ({endorsementRows.length})</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                NEW RU: <strong className="font-mono tabular-nums">{newRows.length}</strong>
              </span>
              <span className="text-[#646bd9] dark:text-[#969cf7] font-medium">
                OLD RU: <strong className="font-mono tabular-nums">{oldRows.length}</strong>
              </span>
              <span className="text-rose-600 dark:text-rose-400 font-medium">
                &gt;3 No Response: <strong className="font-mono tabular-nums">{overThreeCount}</strong>
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                TU: <strong className="font-mono tabular-nums">{uniqueTuCount}</strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-slate-200/70 dark:bg-[#2b2e33] p-0.5 text-xs">
                {(
                  [
                    {key: 'all', label: 'All (NEW & OLD)'},
                    {key: 'NEW', label: 'NEW RU'},
                    {key: 'OLD', label: 'OLD RU'},
                  ] as const
                ).map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setCategoryFilter(t.key)}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      categoryFilter === t.key
                        ? 'bg-white dark:bg-[#3a3f47] text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {viewTab === 'for_follow_up' && (
                <div className="inline-flex rounded-lg bg-slate-200/70 dark:bg-[#2b2e33] p-0.5 text-xs">
                  {(
                    [
                      {key: 'all', label: 'All For Follow Up'},
                      {key: 'within_3', label: '0–3 Chat FUP'},
                      {key: 'over_3', label: '>3 FUP · No Response'},
                    ] as const
                  ).map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setFollowUpScope(s.key)}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                        followUpScope === s.key
                          ? 'bg-white dark:bg-[#3a3f47] text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | 'online' | 'offline')}
                aria-label="Filter report by online or offline status"
                className="min-h-[32px] px-2.5 rounded-lg bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#373b42] text-xs text-slate-800 dark:text-slate-100 focus:outline-none"
              >
                <option value="all">Online + Offline</option>
                <option value="online">Online Only</option>
                <option value="offline">Offline Only</option>
              </select>

              <select
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                aria-label="Filter report by date"
                className="min-h-[32px] px-2.5 rounded-lg bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#373b42] text-xs text-slate-800 dark:text-slate-100 focus:outline-none"
              >
                <option value="all">All Dates</option>
                <option value="today">Today ({todayYmd})</option>
                {availableDates
                  .filter((d) => d !== todayYmd)
                  .map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
              </select>

              <select
                value={tuFilter}
                onChange={(e) => setTuFilter(e.target.value)}
                aria-label="Filter report by TU profile"
                className="min-h-[32px] px-2.5 rounded-lg bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#373b42] text-xs text-slate-800 dark:text-slate-100 focus:outline-none"
              >
                <option value="all">All TU Profiles</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name.split(' ')[0]} ({p.id})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div className="px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300">
              {error}
            </div>
          )}

          {viewTab === 'endorsement' ? (
            <div className="space-y-4">
              {/* Live Google Sheets Team Sync Card */}
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] dark:bg-emerald-500/[0.07] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                      <FileSpreadsheet className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                        <span>Live Google Sheets Team Sync (Para sa Lahat ng Shift)</span>
                        {gsheetLastSync && (
                          <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-300">
                            Synced {gsheetLastSync}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        I-link ang team Google Sheet o gumawa ng bagong shared sheet para makita at ma-update ng AM/MID/GY shifts kahit ikaw lang ang may access sa app.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {googleNeedsAuth || !googleToken ? (
                      <GoogleSignInButton
                        onClick={() => void handleGoogleLoginClick()}
                        disabled={googleAuthBusy}
                        label={googleAuthBusy ? 'Signing in...' : 'Sign in with Google'}
                      />
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] px-2.5 py-1 rounded-lg bg-white/80 dark:bg-[#24272b] border border-emerald-500/30 text-slate-700 dark:text-slate-200 font-medium">
                          {googleUser?.email || 'Google Connected'}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleGoogleLogoutClick()}
                          title="Sign out Google account"
                          className="min-h-[30px] px-2.5 rounded-lg bg-slate-200/80 dark:bg-[#2b2e33] hover:bg-rose-500/15 text-slate-700 dark:text-slate-200 hover:text-rose-600 text-xs inline-flex items-center gap-1"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>Sign out</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {!googleNeedsAuth && googleToken && (
                  <div className="space-y-2.5 pt-1 border-t border-emerald-500/20">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={gsheetInput}
                        onChange={(e) => setGsheetInput(e.target.value)}
                        placeholder="Paste Google Sheets URL or Spreadsheet ID..."
                        className="flex-1 min-w-[240px] min-h-[34px] px-3 rounded-lg bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#373b42] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                      />
                      <button
                        type="button"
                        disabled={gsheetBusy}
                        onClick={() => void handleConnectAndPullSheet()}
                        className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <CloudDownload className="w-3.5 h-3.5" />
                        <span>{gsheetBusy ? 'Syncing...' : 'Connect & Pull Sheet'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={gsheetBusy}
                        onClick={() =>
                          setPendingGoogleConfirm({
                            type: 'create_sheet',
                            title: newSheetTitle.trim() || 'ENDORSEMENT SHEET - LIVE',
                            tabTitle: newTabTitle.trim() || 'Live Endorsement',
                            rowCount: filteredEndorsementRows.length,
                          })
                        }
                        className="min-h-[34px] px-3 rounded-lg bg-[#646bd9] hover:bg-[#575ec7] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <FilePlus2 className="w-3.5 h-3.5" />
                        <span>Create New Google Sheet</span>
                      </button>
                    </div>

                    {gsheetMeta && (
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                        <span className="font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[220px]">
                          {gsheetMeta.title}
                        </span>
                        <select
                          value={gsheetTab}
                          onChange={(e) => void handleSwitchGoogleTab(e.target.value)}
                          aria-label="Select Google Sheet tab"
                          className="min-h-[32px] px-2.5 rounded-lg bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#373b42] text-xs text-slate-800 dark:text-slate-100 focus:outline-none"
                        >
                          {gsheetMeta.sheets.map((s) => (
                            <option key={s.sheetId} value={s.title}>
                              Tab: {s.title}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          disabled={gsheetBusy || !gsheetTab}
                          onClick={() => void handleConnectAndPullSheet(gsheetTab)}
                          className="min-h-[32px] px-2.5 rounded-lg bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#373b42] hover:bg-slate-100 dark:hover:bg-[#34383e] text-slate-800 dark:text-slate-100 font-medium inline-flex items-center gap-1"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${gsheetBusy ? 'animate-spin' : ''}`} />
                          <span>Pull Updates</span>
                        </button>

                        <button
                          type="button"
                          disabled={gsheetBusy || !gsheetTab}
                          onClick={() =>
                            setPendingGoogleConfirm({
                              type: 'append_rows',
                              spreadsheetTitle: gsheetMeta.title,
                              tabTitle: gsheetTab,
                              candidateCount: liveEndorsementRows.length,
                            })
                          }
                          className="min-h-[32px] px-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1"
                        >
                          <CloudUpload className="w-3.5 h-3.5" />
                          <span>Append New Live Rows</span>
                        </button>

                        <button
                          type="button"
                          disabled={gsheetBusy || !gsheetTab || filteredEndorsementRows.length === 0}
                          onClick={() =>
                            setPendingGoogleConfirm({
                              type: 'overwrite_tab',
                              spreadsheetTitle: gsheetMeta.title,
                              tabTitle: gsheetTab,
                              rowCount: filteredEndorsementRows.length,
                            })
                          }
                          className="min-h-[32px] px-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1"
                        >
                          <CloudUpload className="w-3.5 h-3.5" />
                          <span>Update Full Tab</span>
                        </button>

                        <button
                          type="button"
                          disabled={gsheetBusy}
                          onClick={() => {
                            const suggested = `Live ${formatDateLongLabel(todayYmd)}`;
                            setNewTabTitle(suggested);
                            setPendingGoogleConfirm({
                              type: 'create_tab',
                              spreadsheetTitle: gsheetMeta.title,
                              tabTitle: suggested,
                            });
                          }}
                          className="min-h-[32px] px-2.5 rounded-lg bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#373b42] hover:bg-slate-100 text-slate-700 dark:text-slate-200 font-medium inline-flex items-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>New Tab</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleCopySheetShareLink()}
                          className="min-h-[32px] px-2.5 rounded-lg bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#373b42] hover:bg-slate-100 text-slate-700 dark:text-slate-200 font-medium inline-flex items-center gap-1"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          <span>Copy Sheet Link</span>
                        </button>

                        <a
                          href={gsheetMeta.spreadsheetUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[32px] px-2.5 rounded-lg bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 font-semibold inline-flex items-center gap-1 hover:bg-emerald-600/25"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Open Sheet</span>
                        </a>
                      </div>
                    )}
                  </div>
                )}

                {gsheetError && (
                  <div className="px-3 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                    {gsheetError}
                  </div>
                )}
              </div>

              {/* Endorsement Controls */}
              <div className="rounded-xl border border-slate-200 dark:border-[#32363c] bg-slate-50/80 dark:bg-[#1e2024] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".csv,.txt"
                      onChange={handleUploadCsvFile}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[34px] px-3 rounded-lg bg-[#646bd9] hover:bg-[#575ec7] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload Endorsement CSV</span>
                    </button>
                    <button
                      type="button"
                      disabled={loadingSample}
                      onClick={() => void handleLoadSampleSheet()}
                      className="min-h-[34px] px-3 rounded-lg bg-slate-200 dark:bg-[#2b2e33] hover:bg-slate-300 dark:hover:bg-[#363a40] text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-500" />
                      <span>{loadingSample ? 'Loading Sample...' : 'Load Sample Sheet'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleAutoMergeLive}
                      className="min-h-[34px] px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Auto-Update from Live</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleAddManualEndorsementRow}
                      className="min-h-[34px] px-2.5 rounded-lg bg-slate-200 dark:bg-[#2b2e33] hover:bg-slate-300 dark:hover:bg-[#363a40] text-slate-800 dark:text-slate-100 text-xs font-medium inline-flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Row</span>
                    </button>
                    {importedSheetRows.length > 0 && (
                      <button
                        type="button"
                        onClick={handleResetSheetToLive}
                        className="min-h-[34px] px-2.5 rounded-lg text-xs text-slate-500 dark:text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 inline-flex items-center gap-1"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Live Only</span>
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyEndorsementTsv()}
                      disabled={filteredEndorsementRows.length === 0}
                      className="min-h-[34px] px-3 rounded-lg bg-slate-200 dark:bg-[#2b2e33] hover:bg-slate-300 dark:hover:bg-[#363a40] disabled:opacity-40 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      {copied ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>Copy TSV (Google Sheets)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadEndorsementCsv}
                      disabled={filteredEndorsementRows.length === 0}
                      className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download Updated CSV</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 text-xs">
                  <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                    <span>Operator:</span>
                    <input
                      type="text"
                      value={sheetOperator}
                      onChange={(e) => setSheetOperator(e.target.value)}
                      placeholder="Handler name"
                      className="min-h-[30px] w-40 px-2.5 rounded-lg bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#373b42] text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                    />
                  </label>

                  <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                    <span>Shift:</span>
                    <select
                      value={sheetShiftOverride}
                      onChange={(e) => setSheetShiftOverride(e.target.value)}
                      className="min-h-[30px] px-2 rounded-lg bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#373b42] text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                    >
                      <option value="auto">Auto by time</option>
                      {SHIFT_OPTIONS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                    <span>Sheet Date:</span>
                    <select
                      value={sheetDateFilter}
                      onChange={(e) => setSheetDateFilter(e.target.value)}
                      className="min-h-[30px] px-2 rounded-lg bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#373b42] text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                    >
                      <option value="all">All Dates ({endorsementDates.length})</option>
                      {endorsementDates.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </label>

                  <input
                    type="text"
                    value={sheetSearch}
                    onChange={(e) => setSheetSearch(e.target.value)}
                    placeholder="Search RU, ID, notes, operator..."
                    className="min-h-[30px] w-52 px-2.5 rounded-lg bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#373b42] text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                  />

                  <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200 cursor-pointer ml-auto">
                    <input
                      type="checkbox"
                      checked={twoWayOnly}
                      onChange={(e) => setTwoWayOnly(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600 text-[#646bd9]"
                    />
                    <span>Active 2-way RUs only (exclude seeners/deadma)</span>
                  </label>
                </div>

                {sheetStatusMsg && (
                  <div className="px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300">
                    {sheetStatusMsg}
                  </div>
                )}
              </div>

              {/* Editable Endorsement Table */}
              <div className="rounded-xl border border-slate-200 dark:border-[#32363c] bg-white dark:bg-[#1e2024] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1220px] text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100 dark:bg-[#292d33] text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-[#373b42] text-left">
                        <th className="px-2.5 py-2 font-semibold whitespace-nowrap">Date</th>
                        <th className="px-2.5 py-2 font-semibold whitespace-nowrap">Operator / Handler</th>
                        <th className="px-2.5 py-2 font-semibold min-w-[200px]">Important info/notes</th>
                        <th className="px-2.5 py-2 font-semibold whitespace-nowrap">SHIFT</th>
                        <th className="px-2.5 py-2 font-semibold whitespace-nowrap">TU SID</th>
                        <th className="px-2.5 py-2 font-semibold whitespace-nowrap">NAME</th>
                        <th className="px-2.5 py-2 font-semibold whitespace-nowrap">OLD RU/TOP RU</th>
                        <th className="px-2.5 py-2 font-semibold whitespace-nowrap">NEW RU</th>
                        <th className="px-2.5 py-2 font-semibold whitespace-nowrap">Paid content</th>
                        <th className="px-2.5 py-2 font-semibold whitespace-nowrap">How many sent</th>
                        <th className="px-2.5 py-2 font-semibold whitespace-nowrap">AM FOLLOW</th>
                        <th className="px-2.5 py-2 font-semibold whitespace-nowrap">MID FOLLOW</th>
                        <th className="px-2.5 py-2 font-semibold whitespace-nowrap">GY FOLLOW</th>
                        <th className="px-2 py-2 font-semibold text-center whitespace-nowrap">Act</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-[#2e3238]">
                      {visibleEndorsementRows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={14}
                            className="p-6 text-center text-xs text-slate-500 dark:text-slate-400"
                          >
                            No Endorsement rows yet. Click &quot;Auto-Update from Live&quot;, &quot;Load Sample Sheet&quot;, or upload your Google Sheets CSV.
                          </td>
                        </tr>
                      ) : (
                        visibleEndorsementRows.map((row) => (
                          <tr
                            key={row.id}
                            className={`hover:bg-slate-50 dark:hover:bg-[#252930] ${
                              row.source === 'live'
                                ? 'bg-emerald-500/[0.04]'
                                : row.source === 'merged'
                                ? 'bg-sky-500/[0.04]'
                                : ''
                            }`}
                          >
                            <td className="px-2 py-1.5 whitespace-nowrap font-medium text-slate-700 dark:text-slate-200">
                              <div className="flex items-center gap-1">
                                <span>{row.dateLabel}</span>
                                {row.source !== 'sheet' && (
                                  <span
                                    className={`px-1 py-0.2 rounded text-[9px] font-bold uppercase ${
                                      row.source === 'live'
                                        ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                                        : 'bg-sky-500/20 text-sky-600 dark:text-sky-300'
                                    }`}
                                  >
                                    {row.source}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-1.5 py-1">
                              <input
                                type="text"
                                value={row.operator}
                                onChange={(e) =>
                                  handleUpdateEndorsementField(row.id, {operator: e.target.value})
                                }
                                className="w-32 px-1.5 py-1 rounded bg-transparent hover:bg-white dark:hover:bg-[#2b2e33] focus:bg-white dark:focus:bg-[#2b2e33] border border-transparent focus:border-[#646bd9] text-xs text-slate-800 dark:text-slate-100 focus:outline-none"
                              />
                            </td>
                            <td className="px-1.5 py-1">
                              <input
                                type="text"
                                value={row.notes}
                                placeholder="Important notes..."
                                onChange={(e) =>
                                  handleUpdateEndorsementField(row.id, {notes: e.target.value})
                                }
                                className="w-full min-w-[180px] px-1.5 py-1 rounded bg-transparent hover:bg-white dark:hover:bg-[#2b2e33] focus:bg-white dark:focus:bg-[#2b2e33] border border-transparent focus:border-[#646bd9] text-xs text-slate-700 dark:text-slate-200 focus:outline-none"
                              />
                            </td>
                            <td className="px-1.5 py-1">
                              <select
                                value={row.shift}
                                onChange={(e) =>
                                  handleUpdateEndorsementField(row.id, {shift: e.target.value})
                                }
                                className="px-1.5 py-1 rounded bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#373b42] text-xs text-slate-800 dark:text-slate-100 focus:outline-none"
                              >
                                {!SHIFT_OPTIONS.includes(row.shift as (typeof SHIFT_OPTIONS)[number]) && (
                                  <option value={row.shift}>{row.shift}</option>
                                )}
                                {SHIFT_OPTIONS.map((s) => (
                                  <option key={s} value={s}>
                                    {s}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-1.5 py-1 whitespace-nowrap">
                              <input
                                type="text"
                                value={row.tuSid}
                                onChange={(e) =>
                                  handleUpdateEndorsementField(row.id, {tuSid: e.target.value})
                                }
                                className="w-36 px-1.5 py-1 rounded bg-transparent hover:bg-white dark:hover:bg-[#2b2e33] focus:bg-white dark:focus:bg-[#2b2e33] border border-transparent focus:border-[#646bd9] text-xs font-mono text-slate-800 dark:text-slate-100 focus:outline-none"
                              />
                            </td>
                            <td className="px-1.5 py-1">
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  value={row.ruName}
                                  onChange={(e) =>
                                    handleUpdateEndorsementField(row.id, {ruName: e.target.value})
                                  }
                                  className="w-24 px-1.5 py-1 rounded bg-transparent hover:bg-white dark:hover:bg-[#2b2e33] focus:bg-white dark:focus:bg-[#2b2e33] border border-transparent focus:border-[#646bd9] text-xs font-semibold text-slate-900 dark:text-white focus:outline-none"
                                />
                                {row.conversationId && (
                                  <button
                                    type="button"
                                    title="Open conversation"
                                    onClick={() => {
                                      onOpenConversation(row.conversationId!);
                                      onClose();
                                    }}
                                    className="px-1.5 py-0.5 rounded bg-[#646bd9]/15 text-[#646bd9] dark:text-[#969cf7] text-[10px] font-semibold hover:bg-[#646bd9]/25"
                                  >
                                    Chat
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="px-1.5 py-1">
                              <input
                                type="text"
                                value={row.oldRuId}
                                onChange={(e) =>
                                  handleUpdateEndorsementField(row.id, {oldRuId: e.target.value})
                                }
                                className="w-24 px-1.5 py-1 rounded bg-transparent hover:bg-white dark:hover:bg-[#2b2e33] focus:bg-white dark:focus:bg-[#2b2e33] border border-transparent focus:border-[#646bd9] text-xs font-mono text-indigo-700 dark:text-indigo-300 focus:outline-none"
                              />
                            </td>
                            <td className="px-1.5 py-1">
                              <input
                                type="text"
                                value={row.newRuId}
                                onChange={(e) =>
                                  handleUpdateEndorsementField(row.id, {newRuId: e.target.value})
                                }
                                className="w-24 px-1.5 py-1 rounded bg-transparent hover:bg-white dark:hover:bg-[#2b2e33] focus:bg-white dark:focus:bg-[#2b2e33] border border-transparent focus:border-[#646bd9] text-xs font-mono text-emerald-700 dark:text-emerald-300 focus:outline-none"
                              />
                            </td>
                            <td className="px-1.5 py-1">
                              <select
                                value={row.paidContent}
                                onChange={(e) =>
                                  handleUpdateEndorsementField(row.id, {paidContent: e.target.value})
                                }
                                className="px-1.5 py-1 rounded bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#373b42] text-xs text-slate-800 dark:text-slate-100 focus:outline-none"
                              >
                                {!PAID_CONTENT_OPTIONS.includes(
                                  row.paidContent as (typeof PAID_CONTENT_OPTIONS)[number]
                                ) && <option value={row.paidContent}>{row.paidContent}</option>}
                                {PAID_CONTENT_OPTIONS.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-1.5 py-1">
                              <select
                                value={row.howManySent}
                                onChange={(e) =>
                                  handleUpdateEndorsementField(row.id, {howManySent: e.target.value})
                                }
                                className="px-1.5 py-1 rounded bg-white dark:bg-[#2b2e33] border border-slate-200 dark:border-[#373b42] text-xs text-slate-800 dark:text-slate-100 focus:outline-none"
                              >
                                {!HOW_MANY_OPTIONS.includes(
                                  row.howManySent as (typeof HOW_MANY_OPTIONS)[number]
                                ) && <option value={row.howManySent}>{row.howManySent}</option>}
                                {HOW_MANY_OPTIONS.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            </td>
                            {(['amFollow', 'midFollow', 'gyFollow'] as const).map((field) => {
                              const val = row[field];
                              const norm = val.trim().toLowerCase();
                              const badgeTone =
                                norm === 'done'
                                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                  : norm.includes('block') || norm.includes('delete') || norm === 'no user'
                                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                                  : 'border-slate-200 dark:border-[#373b42] bg-white dark:bg-[#2b2e33] text-slate-700 dark:text-slate-200';
                              return (
                                <td key={field} className="px-1.5 py-1">
                                  <select
                                    value={val}
                                    onChange={(e) =>
                                      handleUpdateEndorsementField(row.id, {[field]: e.target.value})
                                    }
                                    className={`px-1.5 py-1 rounded border text-xs font-medium focus:outline-none ${badgeTone}`}
                                  >
                                    {!FOLLOW_STATUS_OPTIONS.includes(
                                      val as (typeof FOLLOW_STATUS_OPTIONS)[number]
                                    ) && <option value={val}>{val}</option>}
                                    {FOLLOW_STATUS_OPTIONS.map((opt) => (
                                      <option key={opt || 'blank'} value={opt}>
                                        {opt || '—'}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                              );
                            })}
                            <td className="px-2 py-1 text-center">
                              <button
                                type="button"
                                title="Remove row"
                                onClick={() => handleDeleteEndorsementRow(row.id)}
                                className="p-1 rounded text-slate-400 hover:text-rose-500 hover:bg-rose-500/10"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {filteredEndorsementRows.length > visibleEndorsementRows.length && (
                  <div className="px-4 py-2.5 border-t border-slate-200 dark:border-[#32363c] flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#24272b]">
                    <span>
                      Showing {visibleEndorsementRows.length} of {filteredEndorsementRows.length} rows
                    </span>
                    <button
                      type="button"
                      onClick={() => setSheetRowsLimit((prev) => prev + 300)}
                      className="px-3 py-1 rounded-lg bg-[#646bd9]/15 text-[#646bd9] dark:text-[#969cf7] font-semibold hover:bg-[#646bd9]/25"
                    >
                      Show More (+300)
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              {viewTab === 'for_follow_up' && (
                <div className="px-3.5 py-2.5 rounded-xl bg-[#646bd9]/10 border border-[#646bd9]/25 text-xs text-slate-700 dark:text-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Talked-to cycle: <strong>10 Chat limits</strong> &amp; <strong>2 Mail credits</strong> (reset to 10/2 every RU response). Both <strong>Online &amp; Offline</strong> RUs + those with{' '}
                    <strong className="text-rose-600 dark:text-rose-300">&gt;3 FUP · No Response</strong> stay included here for follow-up.
                  </span>
                </div>
              )}

              {categoryFilter !== 'OLD' &&
                renderSection(
                  'NEW RU',
                  viewTab === 'for_follow_up'
                    ? 'New RUs awaiting reply or followed up via chat (incl. >3 no response)'
                    : 'New RUs talked to by TU with date & follow-up count',
                  'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
                  newRows
                )}

              {categoryFilter !== 'NEW' &&
                renderSection(
                  'OLD RU',
                  viewTab === 'for_follow_up'
                    ? 'Old / repeat RUs awaiting reply or followed up via chat (incl. >3 no response)'
                    : 'Old / repeat, VIP & Premium RUs talked to by TU with date',
                  'bg-[#646bd9]/15 text-[#646bd9] dark:text-[#969cf7]',
                  oldRows
                )}
            </>
          )}
        </div>
      </div>

      {/* Explicit Confirmation Modal for Mutating Google Sheets Actions */}
      {pendingGoogleConfirm && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          onClick={() => setPendingGoogleConfirm(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#24272b] border border-slate-200 dark:border-[#373b42] shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {pendingGoogleConfirm.type === 'create_sheet' &&
                    'Create New Shared Google Sheet?'}
                  {pendingGoogleConfirm.type === 'create_tab' &&
                    'Add New Tab to Google Sheet?'}
                  {pendingGoogleConfirm.type === 'append_rows' &&
                    'Append New Live Rows to Google Sheet?'}
                  {pendingGoogleConfirm.type === 'overwrite_tab' &&
                    'Update Full Tab in Google Sheet?'}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {pendingGoogleConfirm.type === 'create_sheet' && (
                    <>
                      This will create a new Google Sheet named{' '}
                      <strong>{pendingGoogleConfirm.title}</strong> with tab{' '}
                      <strong>{pendingGoogleConfirm.tabTitle}</strong> and write{' '}
                      <strong>{pendingGoogleConfirm.rowCount}</strong> endorsement rows.
                    </>
                  )}
                  {pendingGoogleConfirm.type === 'create_tab' && (
                    <>
                      This will add a new tab named{' '}
                      <strong>{pendingGoogleConfirm.tabTitle}</strong> inside{' '}
                      <strong>{pendingGoogleConfirm.spreadsheetTitle}</strong>.
                    </>
                  )}
                  {pendingGoogleConfirm.type === 'append_rows' && (
                    <>
                      This will check{' '}
                      <strong>
                        {pendingGoogleConfirm.spreadsheetTitle} ({pendingGoogleConfirm.tabTitle})
                      </strong>{' '}
                      and append only new live rows (from{' '}
                      <strong>{pendingGoogleConfirm.candidateCount}</strong> active live contacts)
                      that are not yet in the sheet. Existing rows edited by other shifts will not
                      be overwritten.
                    </>
                  )}
                  {pendingGoogleConfirm.type === 'overwrite_tab' && (
                    <>
                      This will replace the contents of tab{' '}
                      <strong>{pendingGoogleConfirm.tabTitle}</strong> inside{' '}
                      <strong>{pendingGoogleConfirm.spreadsheetTitle}</strong> with the{' '}
                      <strong>{pendingGoogleConfirm.rowCount}</strong> currently filtered rows in
                      this table.
                    </>
                  )}
                </p>
              </div>
            </div>

            {pendingGoogleConfirm.type === 'create_sheet' && (
              <div className="space-y-2 text-xs">
                <label className="block text-slate-600 dark:text-slate-300">
                  <span className="block mb-1 font-medium">Spreadsheet Title</span>
                  <input
                    type="text"
                    value={newSheetTitle}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewSheetTitle(val);
                      setPendingGoogleConfirm((prev) =>
                        prev && prev.type === 'create_sheet' ? {...prev, title: val} : prev
                      );
                    }}
                    className="w-full min-h-[34px] px-3 rounded-lg bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#373b42] text-slate-900 dark:text-white focus:outline-none"
                  />
                </label>
              </div>
            )}

            {pendingGoogleConfirm.type === 'create_tab' && (
              <div className="space-y-2 text-xs">
                <label className="block text-slate-600 dark:text-slate-300">
                  <span className="block mb-1 font-medium">New Tab Name</span>
                  <input
                    type="text"
                    value={newTabTitle}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewTabTitle(val);
                      setPendingGoogleConfirm((prev) =>
                        prev && prev.type === 'create_tab' ? {...prev, tabTitle: val} : prev
                      );
                    }}
                    className="w-full min-h-[34px] px-3 rounded-lg bg-slate-50 dark:bg-[#1e2024] border border-slate-200 dark:border-[#373b42] text-slate-900 dark:text-white focus:outline-none"
                  />
                </label>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingGoogleConfirm(null)}
                className="min-h-[36px] px-4 rounded-xl bg-slate-100 dark:bg-[#2e3238] hover:bg-slate-200 dark:hover:bg-[#383d44] text-slate-700 dark:text-slate-200 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeConfirmedGoogleAction()}
                className="min-h-[36px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                Confirm &amp; Sync
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
