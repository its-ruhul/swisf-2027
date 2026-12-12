/**
 * RFC 4180 CSV with spreadsheet formula-injection protection: cells that start
 * with = + - @ tab or CR are prefixed with a single quote.
 */
export function toCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers.map(cell).join(',')];
  for (const row of rows) lines.push(row.map(cell).join(','));
  // BOM so Excel opens UTF-8 (names in Assamese, Khasi, Bengali...) correctly.
  return '﻿' + lines.join('\r\n') + '\r\n';
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = value instanceof Date ? value.toISOString() : typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}
