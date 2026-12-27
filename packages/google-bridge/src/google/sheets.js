// The spreadsheet that holds the memories: reading a tab, adding a row, changing a row.
import { googleApiFetch } from "./request.js";

const GOOGLE_SHEETS_API_BASE = "https://sheets.googleapis.com/v4/spreadsheets";
const SAFE_SHEET_ID_REGEX = /^[A-Za-z0-9_-]{10,120}$/;

function columnLetter(colCount) {
  let n = Math.max(1, Math.min(26, Math.floor(Number(colCount) || 13)));
  return String.fromCharCode(64 + n);
}

export function buildRowFromHeaders(headers, existingRow, patchFields, fallbackArray) {
  if (!Array.isArray(headers) || headers.length === 0) {
    return fallbackArray;
  }
  return headers.map((h) => {
    if (Object.prototype.hasOwnProperty.call(patchFields, h)) {
      return patchFields[h] === null || patchFields[h] === undefined ? "" : String(patchFields[h]);
    }
    if (existingRow && Object.prototype.hasOwnProperty.call(existingRow, h)) {
      return existingRow[h] === null || existingRow[h] === undefined ? "" : String(existingRow[h]);
    }
    return "";
  });
}

function rowsToObjects(values) {
  if (!Array.isArray(values) || values.length < 2) return [];
  const headers = values[0].map((h) => String(h ?? "").trim().toLowerCase());
  const out = [];
  for (let i = 1; i < values.length; i += 1) {
    const row = values[i];
    if (!Array.isArray(row) || row.every((cell) => String(cell ?? "").trim() === "")) continue;
    const obj = Object.create(null);
    for (let c = 0; c < headers.length; c += 1) {
      if (headers[c]) {
        obj[headers[c]] = row[c] !== undefined ? String(row[c]) : "";
      }
    }
    obj.__rowNumber = i + 1;
    out.push(obj);
  }
  return out;
}

export function makeSheets({ cacheTtlMs, fetchFn, now, oauthClient, spreadsheetId }) {
  const safeSheetId = String(spreadsheetId || "").trim();
  const sheetCache = new Map();

  function assertSpreadsheetId() {
    if (!SAFE_SHEET_ID_REGEX.test(safeSheetId)) {
      const err = new Error("Invalid GOOGLE_MEMORY_SHEET_ID.");
      err.code = "INVALID_MEMORY_SHEET_ID";
      throw err;
    }
  }

  function invalidateCache(tabName = null) {
    if (tabName) {
      sheetCache.delete(tabName);
    } else {
      sheetCache.clear();
    }
  }

  async function readTabTable(tabName, { optional = false } = {}) {
    assertSpreadsheetId();
    const cached = sheetCache.get(tabName);
    if (cached && now() - cached.at < cacheTtlMs) {
      return { headers: cached.headers || [], rows: cached.rows };
    }

    const range = encodeURIComponent(`${tabName}!A1:Z500`);
    const url = `${GOOGLE_SHEETS_API_BASE}/${encodeURIComponent(safeSheetId)}/values/${range}`;
    const res = await googleApiFetch(oauthClient, fetchFn, url, {
      method: "GET",
      allowSingleAuthRetry: true
    });

    if (!res.ok) {
      if (optional && (res.status === 400 || res.status === 404)) {
        return { headers: [], rows: [] };
      }
      const err = new Error(`Google Sheets read failed (${tabName}: ${res.status}).`);
      err.code = res.status === 403 ? "GOOGLE_SHEETS_FORBIDDEN" : "GOOGLE_SHEETS_READ_FAILED";
      throw err;
    }

    const data = await res.json().catch(() => ({}));
    const rawValues = Array.isArray(data?.values) ? data.values : [];
    const headers = Array.isArray(rawValues[0])
      ? rawValues[0].map((h) => String(h ?? "").trim().toLowerCase())
      : [];
    const rows = rowsToObjects(rawValues);
    sheetCache.set(tabName, { at: now(), headers, rows });
    return { headers, rows };
  }

  async function readTabRows(tabName, opts = {}) {
    const table = await readTabTable(tabName, opts);
    return table.rows;
  }

  async function appendTabRow(tabName, valuesArray) {
    assertSpreadsheetId();
    const range = encodeURIComponent(`${tabName}!A:Z`);
    // P0: ALWAYS valueInputOption=RAW so Google Sheets NEVER evaluates formulas
    const url = `${GOOGLE_SHEETS_API_BASE}/${encodeURIComponent(safeSheetId)}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
    const res = await googleApiFetch(oauthClient, fetchFn, url, {
      method: "POST",
      allowSingleAuthRetry: false,
      body: { values: [valuesArray] }
    });
    if (!res.ok) {
      const err = new Error(`Google Sheets append failed (${tabName}: ${res.status}).`);
      err.code = res.status === 403 ? "GOOGLE_SHEETS_FORBIDDEN" : "GOOGLE_SHEETS_WRITE_FAILED";
      throw err;
    }
    invalidateCache(tabName);
    return res.json().catch(() => ({}));
  }

  async function updateTabRow(tabName, rowNumber, valuesArray) {
    assertSpreadsheetId();
    const safeRow = Math.floor(Number(rowNumber));
    if (!Number.isSafeInteger(safeRow) || safeRow < 2) {
      const err = new Error("Invalid sheet row number.");
      err.code = "INVALID_SHEET_ROW_NUMBER";
      throw err;
    }
    const endCol = columnLetter(Math.max(13, valuesArray.length));
    const range = encodeURIComponent(`${tabName}!A${safeRow}:${endCol}${safeRow}`);
    // P0: ALWAYS valueInputOption=RAW so Google Sheets NEVER evaluates formulas
    const url = `${GOOGLE_SHEETS_API_BASE}/${encodeURIComponent(safeSheetId)}/values/${range}?valueInputOption=RAW`;
    const res = await googleApiFetch(oauthClient, fetchFn, url, {
      method: "PUT",
      allowSingleAuthRetry: false,
      body: { values: [valuesArray] }
    });
    if (!res.ok) {
      const err = new Error(`Google Sheets row update failed (${tabName}!${safeRow}: ${res.status}).`);
      err.code = res.status === 403 ? "GOOGLE_SHEETS_FORBIDDEN" : "GOOGLE_SHEETS_WRITE_FAILED";
      throw err;
    }
    invalidateCache(tabName);
    return res.json().catch(() => ({}));
  }

  return { invalidateCache, readTabTable, readTabRows, appendTabRow, updateTabRow };
}
