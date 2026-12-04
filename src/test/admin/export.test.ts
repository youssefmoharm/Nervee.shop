import { describe, expect, it } from 'vitest';
import {
  crc32,
  escapeHtml,
  neutralizeFormula,
  toCsv,
  toXlsx,
  toPrintHtml,
  type ExportSpec,
} from '../../admin/lib/export';

interface Row {
  name: string;
  total: number;
  rate: number;
}

const spec: ExportSpec<Row> = {
  name: 'test',
  title: 'Test',
  rows: [
    { name: 'Tee, "navy"', total: 1200, rate: 0.25 },
    { name: '=HYPERLINK("x")', total: 0, rate: 0 },
  ],
  columns: [
    { key: 'name', label: 'Name' },
    { key: 'total', label: 'Total', format: 'money' },
    { key: 'rate', label: 'Rate', format: 'percent' },
  ],
};

describe('CSV export', () => {
  it('quotes, keeps numbers raw and neutralises formulas', () => {
    const csv = toCsv(spec);
    const lines = csv
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toBe('Name,Total,Rate');
    expect(lines[1]).toBe('"Tee, ""navy""",1200,25.0%');
    expect(lines[2].startsWith(`"'=HYPERLINK`)).toBe(true);
  });

  it('neutralizeFormula prefixes dangerous leading characters', () => {
    expect(neutralizeFormula('+1')).toBe("'+1");
    expect(neutralizeFormula('@cmd')).toBe("'@cmd");
    expect(neutralizeFormula('plain')).toBe('plain');
  });
});

describe('XLSX export', () => {
  it('produces a zip archive', () => {
    const bytes = toXlsx(spec);
    expect(bytes[0]).toBe(0x50); // P
    expect(bytes[1]).toBe(0x4b); // K
    expect(bytes.length).toBeGreaterThan(200);
  });

  it('crc32 matches the reference value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});

describe('print export', () => {
  it('escapes cell content', () => {
    expect(escapeHtml('<b>&"')).toBe('&lt;b&gt;&amp;&quot;');
    const html = toPrintHtml({
      ...spec,
      rows: [{ name: '<script>x</script>', total: 1, rate: 0 }],
    });
    expect(html).not.toContain('<script>x');
  });
});
