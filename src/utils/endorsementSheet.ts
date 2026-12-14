import {EndorsementSheetRow, FollowUpReportRow} from '../types';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const MONTH_INDEX: Record<string, number> = Object.fromEntries(
  MONTHS.map((m, idx) => [m.toLowerCase(), idx])
);

export function formatDateLongLabel(ymd?: string, fallbackMs?: number): string {
  if (ymd && /^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    const [y, m, d] = ymd.split('-').map(Number);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${MONTHS[m - 1]} ${d}, ${y}`;
    }
  }
  const dt = fallbackMs && fallbackMs > 0 ? new Date(fallbackMs) : new Date();
  return `${MONTHS[dt.getMonth()]} ${dt.getDate()}, ${dt.getFullYear()}`;
}

export function parseDateLabelToMs(label: string): number {
  const cleaned = label.trim().replace(/\s+/g, ' ');
  const m = cleaned.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m) {
    const monthIdx = MONTH_INDEX[m[1].toLowerCase()];
    const day = Number(m[2]);
    const year = Number(m[3]);
    if (monthIdx !== undefined && day >= 1 && day <= 31) {
      return new Date(year, monthIdx, day).getTime();
    }
  }
  const parsed = Date.parse(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function normalizeDateKey(label: string): string {
  const ms = parseDateLabelToMs(label);
  if (ms > 0) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  }
  return label.trim().toLowerCase();
}

export function detectShiftFromMs(ms?: number): '12-8 shift' | '8-4 shift' | '4-12 shift' {
  const dt = ms && ms > 0 ? new Date(ms) : new Date();
  const h = dt.getHours();
  if (h < 8) return '12-8 shift';
  if (h < 16) return '8-4 shift';
  return '4-12 shift';
}

export function formatHowManySent(count: number): string {
  if (!count || count <= 0) return 'None';
  if (count >= 6) return '6 and up';
  return String(count);
}

export function parseHowManySentWeight(val: string): number {
  const lower = val.trim().toLowerCase();
  if (!lower || lower === 'none' || lower === '0') return 0;
  if (lower.includes('6')) return 6;
  const num = Number.parseInt(lower, 10);
  return Number.isFinite(num) ? num : 0;
}

export function extractTuIdFromSid(tuSid: string): string {
  const m = tuSid.trim().match(/^(\d+)/);
  return m ? m[1] : '';
}

export function formatTuSid(tuId: string, tuName: string): string {
  const cleanId = tuId.trim();
  const cleanFirst = (tuName || '')
    .trim()
    .replace(/^\d+(?:\.\d+)?\s+/, '')
    .split(/\s+/)[0]
    ?.toUpperCase();
  if (cleanId && cleanFirst && !cleanFirst.startsWith('TU')) {
    return `${cleanId} - ${cleanFirst}`;
  }
  return cleanId || tuName || '';
}

/**
 * RFC-4180 compliant CSV parser handling multiline quoted fields and escaped quotes.
 */
export function parseCsvMatrix(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\r') {
        if (clean[i + 1] === '\n') i++;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else if (ch === '\n') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

interface PanelLayout {
  startCol: number;
  endCol: number;
  dateLabel: string;
  colOperator: number;
  colNotes: number;
  colShift: number;
  colTuSid: number;
  colRuName: number;
  colOldRu: number;
  colNewRu: number;
  colPaidContent: number;
  colHowManySent: number;
  colAmFollow: number;
  colMidFollow: number;
  colGyFollow: number;
}

function isShiftHeader(val: string): boolean {
  const norm = val.trim().toLowerCase();
  return norm === 'shift' || norm === '1st message';
}

function isTuHeader(val: string): boolean {
  const norm = val.trim().toLowerCase();
  return norm === 'tu sid' || norm === 'tu name';
}

function isInstructionRow(cells: string[]): boolean {
  const joined = cells.join(' ').trim();
  if (!joined) return true;
  if (/^note!+/i.test(joined) || joined.includes('NOTE!!!!!') || joined.includes('**TASK:**')) {
    return true;
  }
  return false;
}

function looksLikeDateLabel(val: string): boolean {
  return /^[A-Za-z]+\s+\d{1,2},?\s+\d{4}$/.test(val.trim());
}

export interface ParsedEndorsementMatrixResult {
  rows: EndorsementSheetRow[];
  activeStartCol: number;
  lastUsedRowInActivePanel: number;
  existingDateKeys: Set<string>;
}

export function parseEndorsementMatrixDetailed(
  matrix: string[][]
): ParsedEndorsementMatrixResult {
  const panels = new Map<number, PanelLayout>();
  const parsed: Array<EndorsementSheetRow & {dateMs: number; order: number}> = [];
  const existingDateKeys = new Set<string>();
  let activeStartCol = 0;
  let lastUsedRowInActivePanel = 0;
  let rowCounter = 0;

  for (let r = 0; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row || row.length === 0) continue;

    // Detect any panel header blocks on this row (supports multi-column Google Sheets exports)
    const headerStartsThisRow = new Set<number>();
    for (let c = 0; c + 4 < row.length; c++) {
      const shiftCell = (row[c + 2] || '').trim();
      const tuCell = (row[c + 3] || '').trim();
      if (isShiftHeader(shiftCell) && isTuHeader(tuCell)) {
        headerStartsThisRow.add(c);
        activeStartCol = Math.max(activeStartCol, c);
        const dateRaw = (row[c] || '').trim();
        const existingPanel = panels.get(c);
        const dateLabel = looksLikeDateLabel(dateRaw)
          ? dateRaw
          : dateRaw || existingPanel?.dateLabel || 'Unspecified Date';
        if (dateLabel && dateLabel !== 'Unspecified Date') {
          existingDateKeys.add(normalizeDateKey(dateLabel));
        }

        let colPaidContent = -1;
        let colHowManySent = -1;
        let colAmFollow = -1;
        let colMidFollow = -1;
        let colGyFollow = -1;
        let endCol = c + 9;

        for (let k = c + 7; k < Math.min(row.length, c + 14); k++) {
          const h = (row[k] || '').trim().toLowerCase();
          if (!h) continue;
          if (h.includes('paid content')) colPaidContent = k;
          else if (h.includes('how many')) colHowManySent = k;
          else if (h.startsWith('am foll')) colAmFollow = k;
          else if (h.startsWith('mid foll')) colMidFollow = k;
          else if (h.startsWith('gy foll')) {
            colGyFollow = k;
            endCol = k;
            break;
          }
          if (k > endCol) endCol = k;
        }

        panels.set(c, {
          startCol: c,
          endCol,
          dateLabel,
          colOperator: c,
          colNotes: c + 1,
          colShift: c + 2,
          colTuSid: c + 3,
          colRuName: c + 4,
          colOldRu: c + 5,
          colNewRu: c + 6,
          colPaidContent,
          colHowManySent,
          colAmFollow: colAmFollow !== -1 ? colAmFollow : c + 7,
          colMidFollow: colMidFollow !== -1 ? colMidFollow : c + 8,
          colGyFollow: colGyFollow !== -1 ? colGyFollow : c + 9,
        });
      }
    }

    // Track last non-empty row inside the active panel column range (1-based)
    const activePanel = panels.get(activeStartCol);
    if (activePanel) {
      const hasAnyInActive = row
        .slice(activePanel.startCol, activePanel.endCol + 1)
        .some((cell) => String(cell || '').trim().length > 0);
      if (hasAnyInActive) {
        lastUsedRowInActivePanel = r + 1;
      }
    }

    // Parse data cells for each active panel if this row wasn't just its header
    for (const panel of panels.values()) {
      if (headerStartsThisRow.has(panel.startCol)) continue;

      const slice = row.slice(panel.startCol, panel.endCol + 1);
      if (isInstructionRow(slice)) continue;

      const rawDateOrOp = (row[panel.colOperator] || '').trim();
      const notes = (row[panel.colNotes] || '').trim();
      const shift = (row[panel.colShift] || '').trim();
      const tuSid = (row[panel.colTuSid] || '').trim();
      const ruName = (row[panel.colRuName] || '').trim();
      const oldRuId = (row[panel.colOldRu] || '').trim();
      const newRuId = (row[panel.colNewRu] || '').trim();
      const paidContent =
        panel.colPaidContent !== -1 ? (row[panel.colPaidContent] || '').trim() || 'None' : 'None';
      const howManySent =
        panel.colHowManySent !== -1 ? (row[panel.colHowManySent] || '').trim() || 'None' : 'None';
      const amFollow = (row[panel.colAmFollow] || '').trim();
      const midFollow = (row[panel.colMidFollow] || '').trim();
      const gyFollow = (row[panel.colGyFollow] || '').trim();

      // Skip blank shift placeholders with no TU/RU identity
      if (!tuSid && !ruName && !oldRuId && !newRuId) continue;

      // In case date cell was placed inline
      const dateLabel = looksLikeDateLabel(rawDateOrOp) ? rawDateOrOp : panel.dateLabel;
      const operator = looksLikeDateLabel(rawDateOrOp) ? '' : rawDateOrOp;
      const tuId = extractTuIdFromSid(tuSid);
      const dateMs = parseDateLabelToMs(dateLabel);
      if (dateLabel && dateLabel !== 'Unspecified Date') {
        existingDateKeys.add(normalizeDateKey(dateLabel));
      }

      parsed.push({
        id: `sheet-${r}-${panel.startCol}-${rowCounter++}`,
        dateLabel,
        operator,
        notes,
        shift: shift || '8-4 shift',
        tuSid,
        tuId,
        ruName,
        oldRuId,
        newRuId,
        paidContent,
        howManySent,
        amFollow,
        midFollow,
        gyFollow,
        source: 'sheet',
        dateMs,
        order: rowCounter,
      });
    }
  }

  // Sort newest dates first, preserving sheet order within each date
  parsed.sort((a, b) => {
    if (b.dateMs !== a.dateMs) return b.dateMs - a.dateMs;
    return a.order - b.order;
  });

  return {
    rows: parsed.map(({dateMs: _dateMs, order: _order, ...rest}) => rest),
    activeStartCol,
    lastUsedRowInActivePanel,
    existingDateKeys,
  };
}

export function parseEndorsementCsv(text: string): EndorsementSheetRow[] {
  return parseEndorsementMatrixDetailed(parseCsvMatrix(text)).rows;
}

export function buildEndorsementRowsFromReport(
  reportRows: FollowUpReportRow[],
  options: {
    operatorName?: string;
    shiftOverride?: string;
    twoWayOnly?: boolean;
  }
): EndorsementSheetRow[] {
  const {operatorName = '', shiftOverride = 'auto', twoWayOnly = true} = options;
  const filtered = twoWayOnly
    ? reportRows.filter((r) => r.hasTwoWayEngagement)
    : reportRows;

  return filtered.map((r) => {
    const dateLabel = formatDateLongLabel(r.contactDate, r.sortMs);
    const shift =
      shiftOverride && shiftOverride !== 'auto'
        ? shiftOverride
        : detectShiftFromMs(r.sortMs);
    const tuSid = formatTuSid(r.tuId, r.tuName);
    const oldRuId = r.category === 'OLD' ? r.ruNumber : '';
    const newRuId = r.category === 'NEW' ? r.ruNumber : '';
    const paidContent = r.paidContentType || 'None';
    const howManySent = formatHowManySent(r.paidMediaCount || 0);

    let amFollow = '';
    let midFollow = '';
    let gyFollow = '';

    if (r.isBlocked) {
      amFollow = 'Blocked by RU';
      midFollow = 'Blocked by RU';
      gyFollow = 'Blocked by RU';
    } else if (r.ruResponded || r.chatFollowUpCount > 0 || r.source !== 'History') {
      if (shift === '8-4 shift') amFollow = 'Done';
      else if (shift === '4-12 shift') midFollow = 'Done';
      else gyFollow = 'Done';
    }

    const cleanSummary = (r.summary || '').trim();
    const notes =
      cleanSummary &&
      !/^no messages/i.test(cleanSummary) &&
      !/^awaiting/i.test(cleanSummary)
        ? cleanSummary
        : '';

    return {
      id: `live-${r.id}`,
      dateLabel,
      operator: operatorName.trim() || 'Shared Profile',
      notes,
      shift,
      tuSid,
      tuId: r.tuId,
      ruName: r.ruName,
      oldRuId,
      newRuId,
      paidContent,
      howManySent,
      amFollow,
      midFollow,
      gyFollow,
      source: 'live',
      conversationId: r.id,
    };
  });
}

function makeMergeKey(row: EndorsementSheetRow): string {
  const dateKey = normalizeDateKey(row.dateLabel);
  const tuKey = (row.tuId || extractTuIdFromSid(row.tuSid) || row.tuSid).trim().toLowerCase();
  const ruIdKey = (row.oldRuId || row.newRuId || '').trim().toLowerCase();
  const ruKey = ruIdKey || row.ruName.trim().toLowerCase();
  return `${dateKey}|${tuKey}|${ruKey}`;
}

function mergeFollowStatus(existing: string, incoming: string): string {
  const e = existing.trim();
  const inc = incoming.trim();
  if (!e) return inc;
  if (inc === 'Blocked by RU') return inc;
  return e;
}

export function mergeEndorsementRows(
  sheetRows: EndorsementSheetRow[],
  liveRows: EndorsementSheetRow[]
): {rows: EndorsementSheetRow[]; updatedCount: number; addedCount: number} {
  const next = sheetRows.map((r) => ({...r}));
  const indexByKey = new Map<string, number>();

  next.forEach((r, idx) => {
    const key = makeMergeKey(r);
    if (!indexByKey.has(key)) {
      indexByKey.set(key, idx);
    }
  });

  let updatedCount = 0;
  const added: EndorsementSheetRow[] = [];

  for (const live of liveRows) {
    const key = makeMergeKey(live);
    const matchIdx = indexByKey.get(key);
    if (matchIdx !== undefined) {
      const cur = next[matchIdx];
      const liveWeight = parseHowManySentWeight(live.howManySent);
      const curWeight = parseHowManySentWeight(cur.howManySent);

      const mergedPaidContent =
        live.paidContent !== 'None' && (cur.paidContent === 'None' || !cur.paidContent)
          ? live.paidContent
          : cur.paidContent || 'None';
      const mergedHowMany =
        liveWeight > curWeight ? live.howManySent : cur.howManySent || 'None';
      const mergedNotes = cur.notes.trim() ? cur.notes : live.notes;
      const mergedAm = mergeFollowStatus(cur.amFollow, live.amFollow);
      const mergedMid = mergeFollowStatus(cur.midFollow, live.midFollow);
      const mergedGy = mergeFollowStatus(cur.gyFollow, live.gyFollow);

      const changed =
        mergedPaidContent !== cur.paidContent ||
        mergedHowMany !== cur.howManySent ||
        mergedNotes !== cur.notes ||
        mergedAm !== cur.amFollow ||
        mergedMid !== cur.midFollow ||
        mergedGy !== cur.gyFollow ||
        !cur.conversationId;

      if (changed) updatedCount++;

      next[matchIdx] = {
        ...cur,
        ruName: cur.ruName || live.ruName,
        notes: mergedNotes,
        paidContent: mergedPaidContent,
        howManySent: mergedHowMany,
        amFollow: mergedAm,
        midFollow: mergedMid,
        gyFollow: mergedGy,
        conversationId: live.conversationId || cur.conversationId,
        source: 'merged',
      };
    } else {
      added.push(live);
    }
  }

  const combined = [...added, ...next];
  // Group newest dates first while keeping entries coherent
  combined.sort((a, b) => {
    const da = parseDateLabelToMs(a.dateLabel);
    const db = parseDateLabelToMs(b.dateLabel);
    if (db !== da) return db - da;
    return 0;
  });

  return {
    rows: combined,
    updatedCount,
    addedCount: added.length,
  };
}

function escapeCsvCell(value: string): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportEndorsementCsv(rows: EndorsementSheetRow[]): string {
  const lines: string[] = [];
  let currentDate = '';

  for (const row of rows) {
    const rowDate = row.dateLabel || 'Unspecified Date';
    if (rowDate !== currentDate) {
      currentDate = rowDate;
      lines.push(
        [
          rowDate,
          'Important info/notes',
          'SHIFT',
          'TU SID',
          'NAME',
          'OLD RU/TOP RU',
          'NEW RU',
          'Paid content',
          'How many sent',
          'AM FOLLOW',
          'MID FOLLOW',
          'GY FOLLOW',
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }
    lines.push(
      [
        row.operator,
        row.notes,
        row.shift,
        row.tuSid,
        row.ruName,
        row.oldRuId,
        row.newRuId,
        row.paidContent || 'None',
        row.howManySent || 'None',
        row.amFollow,
        row.midFollow,
        row.gyFollow,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return `\uFEFF${lines.join('\r\n')}`;
}

export function exportEndorsementTsv(rows: EndorsementSheetRow[]): string {
  const sanitize = (val: string) => String(val ?? '').replace(/[\t\r\n]+/g, ' ').trim();
  const lines: string[] = [];
  let currentDate = '';

  for (const row of rows) {
    const rowDate = row.dateLabel || 'Unspecified Date';
    if (rowDate !== currentDate) {
      currentDate = rowDate;
      lines.push(
        [
          rowDate,
          'Important info/notes',
          'SHIFT',
          'TU SID',
          'NAME',
          'OLD RU/TOP RU',
          'NEW RU',
          'Paid content',
          'How many sent',
          'AM FOLLOW',
          'MID FOLLOW',
          'GY FOLLOW',
        ].join('\t')
      );
    }
    lines.push(
      [
        sanitize(row.operator),
        sanitize(row.notes),
        sanitize(row.shift),
        sanitize(row.tuSid),
        sanitize(row.ruName),
        sanitize(row.oldRuId),
        sanitize(row.newRuId),
        sanitize(row.paidContent || 'None'),
        sanitize(row.howManySent || 'None'),
        sanitize(row.amFollow),
        sanitize(row.midFollow),
        sanitize(row.gyFollow),
      ].join('\t')
    );
  }

  return lines.join('\n');
}

export function makeEndorsementMergeKey(row: EndorsementSheetRow): string {
  return makeMergeKey(row);
}

export function buildEndorsementValueMatrix(
  rows: EndorsementSheetRow[],
  existingDateKeys?: Set<string>
): string[][] {
  const matrix: string[][] = [];
  let currentDate = '';

  for (const row of rows) {
    const rowDate = row.dateLabel || 'Unspecified Date';
    const rowDateKey = normalizeDateKey(rowDate);
    if (rowDate !== currentDate) {
      currentDate = rowDate;
      if (!existingDateKeys || !existingDateKeys.has(rowDateKey)) {
        matrix.push([
          rowDate,
          'Important info/notes',
          'SHIFT',
          'TU SID',
          'NAME',
          'OLD RU/TOP RU',
          'NEW RU',
          'Paid content',
          'How many sent',
          'AM FOLLOW',
          'MID FOLLOW',
          'GY FOLLOW',
        ]);
        existingDateKeys?.add(rowDateKey);
      }
    }
    matrix.push([
      row.operator,
      row.notes,
      row.shift,
      row.tuSid,
      row.ruName,
      row.oldRuId,
      row.newRuId,
      row.paidContent || 'None',
      row.howManySent || 'None',
      row.amFollow,
      row.midFollow,
      row.gyFollow,
    ]);
  }

  return matrix;
}

