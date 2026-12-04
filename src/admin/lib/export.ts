/**
 * Report exports built from exactly the rows on screen (already filtered by
 * the selected period and filters):
 *   CSV  — UTF-8 with BOM, RFC 4180 quoting, spreadsheet-formula neutralised
 *   XLSX — a minimal Office Open XML workbook (stored zip, typed cells)
 *   PDF  — a print-ready document sent to the browser's print dialog
 *          ("Save as PDF"), so no PDF library ships to the browser
 */

export type ColumnFormat = 'text' | 'money' | 'number' | 'percent' | 'date' | 'datetime';

export interface ExportColumn<Row> {
  key: string;
  label: string;
  format?: ColumnFormat;
  value?: (row: Row) => unknown;
}

export interface ExportSpec<Row> {
  /** File name stem, e.g. "orders". */
  name: string;
  title: string;
  /** Human-readable filter/period description printed on the document. */
  subtitle?: string;
  columns: ExportColumn<Row>[];
  rows: Row[];
}

function cellValue<Row>(col: ExportColumn<Row>, row: Row): unknown {
  if (col.value) return col.value(row);
  return (row as Record<string, unknown>)[col.key];
}

function displayValue(value: unknown, format: ColumnFormat = 'text'): string {
  if (value === null || value === undefined || value === '') return '';
  if (format === 'date' || format === 'datetime') {
    const d = new Date(String(value));
    if (Number.isNaN(d.getTime())) return String(value);
    return format === 'date'
      ? d.toISOString().slice(0, 10)
      : d.toISOString().replace('T', ' ').slice(0, 16);
  }
  if (format === 'percent' && typeof value === 'number') return `${(value * 100).toFixed(1)}%`;
  if (Array.isArray(value)) return value.join('; ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** Cells starting with = + - @ (or control chars) are executed by spreadsheets; prefix them. */
export function neutralizeFormula(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

const BOM = String.fromCharCode(0xfeff);

export function toCsv<Row>(spec: ExportSpec<Row>): string {
  const esc = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [spec.columns.map(c => esc(c.label)).join(',')];
  for (const row of spec.rows) {
    lines.push(
      spec.columns
        .map(c => {
          const v = cellValue(c, row);
          if (typeof v === 'number' && c.format !== 'percent') return String(v);
          return esc(neutralizeFormula(displayValue(v, c.format)));
        })
        .join(','),
    );
  }
  // UTF-8 byte-order mark so Excel opens Arabic names correctly.
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------------------
// XLSX (stored zip)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Minimal zip writer (STORE, no compression) — enough for an .xlsx package. */
export function zipStore(files: { name: string; data: string }[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = enc.encode(f.data);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, data);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, data.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

const xmlEsc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

function colName(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function toXlsx<Row>(spec: ExportSpec<Row>): Uint8Array {
  const rows: string[] = [];
  const header = spec.columns
    .map(
      (c, i) => `<c r="${colName(i)}1" t="inlineStr" s="1"><is><t>${xmlEsc(c.label)}</t></is></c>`,
    )
    .join('');
  rows.push(`<row r="1">${header}</row>`);
  spec.rows.forEach((row, ri) => {
    const r = ri + 2;
    const cells = spec.columns
      .map((c, ci) => {
        const ref = `${colName(ci)}${r}`;
        const v = cellValue(c, row);
        if (typeof v === 'number' && Number.isFinite(v)) {
          const style = c.format === 'percent' ? ' s="3"' : c.format === 'money' ? ' s="2"' : '';
          return `<c r="${ref}"${style}><v>${v}</v></c>`;
        }
        const text = displayValue(v, c.format);
        return text
          ? `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(text)}</t></is></c>`
          : '';
      })
      .join('');
    rows.push(`<row r="${r}">${cells}</row>`);
  });
  const widths = spec.columns
    .map(
      (c, i) =>
        `<col min="${i + 1}" max="${i + 1}" width="${Math.min(
          48,
          Math.max(10, c.label.length + 4),
        )}" customWidth="1"/>`,
    )
    .join('');

  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths}</cols><sheetData>${rows.join(
    '',
  )}</sheetData></worksheet>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;EGP &quot;#,##0"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`;
  const sheetName = xmlEsc(spec.title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' ') || 'Report');
  return zipStore([
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: 'xl/worksheets/sheet1.xml', data: sheet },
    { name: 'xl/styles.xml', data: styles },
  ]);
}

// ---------------------------------------------------------------------------
// PDF (print)
// ---------------------------------------------------------------------------

const htmlEsc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function printValue(v: unknown, format?: ColumnFormat): string {
  if (typeof v === 'number' && format === 'money')
    return `EGP ${Math.round(v).toLocaleString('en-US')}`;
  if (typeof v === 'number' && format === 'percent') return `${(v * 100).toFixed(1)}%`;
  if (typeof v === 'number') return v.toLocaleString('en-US');
  return displayValue(v, format);
}

export function toPrintHtml<Row>(spec: ExportSpec<Row>): string {
  const head = spec.columns.map(c => `<th>${htmlEsc(c.label)}</th>`).join('');
  const body = spec.rows
    .map(
      row =>
        `<tr>${spec.columns
          .map(c => {
            const v = cellValue(c, row);
            const numeric = typeof v === 'number';
            return `<td${numeric ? ' class="n"' : ''}>${htmlEsc(printValue(v, c.format))}</td>`;
          })
          .join('')}</tr>`,
    )
    .join('');
  const generated = new Date().toLocaleString('en-GB');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${htmlEsc(spec.title)}</title>
<style>
@page { size: A4 landscape; margin: 14mm; }
body { font-family: Inter, Arial, sans-serif; color: #061735; font-size: 10px; }
h1 { font-size: 16px; margin: 0 0 4px; letter-spacing: .04em; text-transform: uppercase; }
.meta { color: #525e73; margin-bottom: 12px; }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; border-bottom: 1.5px solid #061735; padding: 5px 6px; font-size: 9px; text-transform: uppercase; letter-spacing: .06em; }
td { border-bottom: 1px solid #e1e5eb; padding: 4px 6px; vertical-align: top; }
td.n { text-align: right; font-variant-numeric: tabular-nums; }
tr { page-break-inside: avoid; }
footer { margin-top: 10px; color: #7c879a; }
</style></head><body>
<h1>NERVE · ${htmlEsc(spec.title)}</h1>
<div class="meta">${htmlEsc(spec.subtitle ?? '')}${spec.subtitle ? ' · ' : ''}${
    spec.rows.length
  } rows · generated ${htmlEsc(generated)}</div>
<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
<footer>Figures come from recorded orders, payments and refunds. Confidential — internal use only.</footer>
</body></html>`;
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function stamp(): string {
  return new Date().toISOString().slice(0, 10);
}

export type ExportFormat = 'csv' | 'xlsx' | 'pdf';

export function runExport<Row>(spec: ExportSpec<Row>, format: ExportFormat): void {
  const base = `nerve-${spec.name}-${stamp()}`;
  if (format === 'csv') {
    download(new Blob([toCsv(spec)], { type: 'text/csv;charset=utf-8' }), `${base}.csv`);
  } else if (format === 'xlsx') {
    download(
      // Copy into a plain ArrayBuffer-backed view (Blob rejects SharedArrayBuffer views).
      new Blob([new Uint8Array(toXlsx(spec))], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      `${base}.xlsx`,
    );
  } else {
    printHtml(toPrintHtml(spec));
  }
}

/** Opens the browser print dialog (print or "Save as PDF") for a standalone HTML document. */
export function printHtml(html: string): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.position = 'fixed';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc || !frame.contentWindow) {
    frame.remove();
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  window.setTimeout(() => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    window.setTimeout(() => frame.remove(), 60_000);
  }, 150);
}

/** Escapes text for HTML documents built by hand (invoices). */
export function escapeHtml(value: unknown): string {
  return htmlEsc(value === null || value === undefined ? '' : String(value));
}
