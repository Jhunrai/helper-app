import {EndorsementSheetRow} from '../types';
import {
  buildEndorsementValueMatrix,
  makeEndorsementMergeKey,
  parseEndorsementMatrixDetailed,
} from './endorsementSheet';

const SHEETS_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

export interface GoogleSheetTabInfo {
  sheetId: number;
  title: string;
  index: number;
  rowCount: number;
}

export interface GoogleSpreadsheetMeta {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  sheets: GoogleSheetTabInfo[];
}

export interface GoogleSheetReadResult {
  rows: EndorsementSheetRow[];
  activeStartCol: number;
  lastUsedRowInActivePanel: number;
  existingDateKeys: Set<string>;
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch) return urlMatch[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

export function colIndexToA1(colIndex: number): string {
  let n = Math.max(0, colIndex);
  let res = '';
  while (n >= 0) {
    res = String.fromCharCode((n % 26) + 65) + res;
    n = Math.floor(n / 26) - 1;
  }
  return res;
}

function quoteSheetName(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

async function sheetsFetch<T>(
  url: string,
  accessToken: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      (data as {error?: {message?: string}})?.error?.message ||
      `Google Sheets API error (${res.status})`;
    const err = new Error(msg) as Error & {status?: number};
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export async function fetchSpreadsheetMetadata(
  spreadsheetId: string,
  accessToken: string
): Promise<GoogleSpreadsheetMeta> {
  const fields =
    'spreadsheetId,properties.title,spreadsheetUrl,sheets.properties(sheetId,title,index,gridProperties.rowCount)';
  const data = await sheetsFetch<{
    spreadsheetId: string;
    properties?: {title?: string};
    spreadsheetUrl?: string;
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        index?: number;
        gridProperties?: {rowCount?: number};
      };
    }>;
  }>(`${SHEETS_BASE}/${spreadsheetId}?fields=${encodeURIComponent(fields)}`, accessToken);

  return {
    spreadsheetId: data.spreadsheetId || spreadsheetId,
    title: data.properties?.title || 'Untitled Spreadsheet',
    spreadsheetUrl:
      data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    sheets: (data.sheets || []).map((s, idx) => ({
      sheetId: s.properties?.sheetId ?? idx,
      title: s.properties?.title || `Sheet${idx + 1}`,
      index: s.properties?.index ?? idx,
      rowCount: s.properties?.gridProperties?.rowCount ?? 1000,
    })),
  };
}

export async function readEndorsementTabFromGoogleSheet(
  spreadsheetId: string,
  sheetTitle: string,
  accessToken: string
): Promise<GoogleSheetReadResult> {
  const range = `${quoteSheetName(sheetTitle)}!A1:AZ5000`;
  const data = await sheetsFetch<{values?: unknown[][]}>(
    `${SHEETS_BASE}/${spreadsheetId}/values/${encodeURIComponent(range)}`,
    accessToken
  );
  const matrix: string[][] = (data.values || []).map((row) =>
    Array.isArray(row) ? row.map((cell) => String(cell ?? '')) : []
  );
  return parseEndorsementMatrixDetailed(matrix);
}

export async function createEndorsementGoogleSheet(
  title: string,
  tabTitle: string,
  rows: EndorsementSheetRow[],
  accessToken: string
): Promise<{
  meta: GoogleSpreadsheetMeta;
  tabTitle: string;
  writtenRows: number;
}> {
  const created = await sheetsFetch<{
    spreadsheetId: string;
    spreadsheetUrl?: string;
    properties?: {title?: string};
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        index?: number;
        gridProperties?: {rowCount?: number};
      };
    }>;
  }>(SHEETS_BASE, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: {title: title.trim() || 'Endorsement Sheet - Live Sync'},
      sheets: [
        {
          properties: {
            title: tabTitle.trim() || 'Live Endorsement',
            gridProperties: {frozenRowCount: 1},
          },
        },
      ],
    }),
  });

  const finalTabTitle = created.sheets?.[0]?.properties?.title || tabTitle;
  const values = buildEndorsementValueMatrix(rows);

  if (values.length > 0) {
    const range = `${quoteSheetName(finalTabTitle)}!A1`;
    await sheetsFetch(
      `${SHEETS_BASE}/${created.spreadsheetId}/values/${encodeURIComponent(
        range
      )}?valueInputOption=USER_ENTERED`,
      accessToken,
      {
        method: 'PUT',
        body: JSON.stringify({values}),
      }
    );
  }

  return {
    meta: {
      spreadsheetId: created.spreadsheetId,
      title: created.properties?.title || title,
      spreadsheetUrl:
        created.spreadsheetUrl ||
        `https://docs.google.com/spreadsheets/d/${created.spreadsheetId}/edit`,
      sheets: (created.sheets || []).map((s, idx) => ({
        sheetId: s.properties?.sheetId ?? idx,
        title: s.properties?.title || finalTabTitle,
        index: s.properties?.index ?? idx,
        rowCount: s.properties?.gridProperties?.rowCount ?? 1000,
      })),
    },
    tabTitle: finalTabTitle,
    writtenRows: rows.length,
  };
}

export async function createGoogleSheetTab(
  spreadsheetId: string,
  tabTitle: string,
  accessToken: string
): Promise<GoogleSheetTabInfo> {
  const data = await sheetsFetch<{
    replies?: Array<{
      addSheet?: {
        properties?: {
          sheetId?: number;
          title?: string;
          index?: number;
          gridProperties?: {rowCount?: number};
        };
      };
    }>;
  }>(`${SHEETS_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        {
          addSheet: {
            properties: {
              title: tabTitle.trim() || 'Live Endorsement',
            },
          },
        },
      ],
    }),
  });

  const props = data.replies?.[0]?.addSheet?.properties;
  return {
    sheetId: props?.sheetId ?? Date.now(),
    title: props?.title || tabTitle,
    index: props?.index ?? 0,
    rowCount: props?.gridProperties?.rowCount ?? 1000,
  };
}

async function ensureSheetRowCapacity(
  spreadsheetId: string,
  sheetId: number,
  currentRowCount: number,
  neededRows: number,
  accessToken: string
) {
  if (neededRows <= currentRowCount) return;
  const extra = neededRows - currentRowCount + 50;
  await sheetsFetch(`${SHEETS_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        {
          appendDimension: {
            sheetId,
            dimension: 'ROWS',
            length: extra,
          },
        },
      ],
    }),
  });
}

export async function appendMissingRowsToGoogleSheet(
  spreadsheetId: string,
  tab: GoogleSheetTabInfo,
  rowsToConsider: EndorsementSheetRow[],
  accessToken: string
): Promise<{
  appendedCount: number;
  pulledCount: number;
  rows: EndorsementSheetRow[];
}> {
  // Always pull fresh tab state first so shifts never overwrite each other
  const current = await readEndorsementTabFromGoogleSheet(
    spreadsheetId,
    tab.title,
    accessToken
  );

  const existingKeys = new Set(current.rows.map((r) => makeEndorsementMergeKey(r)));
  const missingRows = rowsToConsider.filter(
    (r) => !existingKeys.has(makeEndorsementMergeKey(r))
  );

  if (missingRows.length === 0) {
    return {
      appendedCount: 0,
      pulledCount: current.rows.length,
      rows: current.rows,
    };
  }

  const values = buildEndorsementValueMatrix(missingRows, new Set(current.existingDateKeys));
  const startColLetter = colIndexToA1(current.activeStartCol);
  const startRow = Math.max(1, current.lastUsedRowInActivePanel + 1);

  await ensureSheetRowCapacity(
    spreadsheetId,
    tab.sheetId,
    tab.rowCount,
    startRow + values.length,
    accessToken
  );

  const targetRange = `${quoteSheetName(tab.title)}!${startColLetter}${startRow}`;
  await sheetsFetch(
    `${SHEETS_BASE}/${spreadsheetId}/values/${encodeURIComponent(
      targetRange
    )}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({values}),
    }
  );

  const refreshed = await readEndorsementTabFromGoogleSheet(
    spreadsheetId,
    tab.title,
    accessToken
  );

  return {
    appendedCount: missingRows.length,
    pulledCount: refreshed.rows.length,
    rows: refreshed.rows,
  };
}

export async function writeFullTabToGoogleSheet(
  spreadsheetId: string,
  tab: GoogleSheetTabInfo,
  rows: EndorsementSheetRow[],
  accessToken: string
): Promise<{writtenRows: number}> {
  const clearRange = `${quoteSheetName(tab.title)}!A1:AZ5000`;
  await sheetsFetch(
    `${SHEETS_BASE}/${spreadsheetId}/values/${encodeURIComponent(clearRange)}:clear`,
    accessToken,
    {method: 'POST', body: '{}'}
  );

  const values = buildEndorsementValueMatrix(rows);
  if (values.length > 0) {
    await ensureSheetRowCapacity(
      spreadsheetId,
      tab.sheetId,
      tab.rowCount,
      values.length + 10,
      accessToken
    );
    const writeRange = `${quoteSheetName(tab.title)}!A1`;
    await sheetsFetch(
      `${SHEETS_BASE}/${spreadsheetId}/values/${encodeURIComponent(
        writeRange
      )}?valueInputOption=USER_ENTERED`,
      accessToken,
      {
        method: 'PUT',
        body: JSON.stringify({values}),
      }
    );
  }

  return {writtenRows: rows.length};
}
