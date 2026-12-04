import { useState } from 'react';
import { Download, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { useAccess } from '../lib/access';
import { logExport } from '../lib/api';
import { runExport, type ExportFormat, type ExportSpec } from '../lib/export';
import { toAdminError } from '../lib/rpc';
import { Button, MenuItem, Popover } from './ui';

/**
 * Downloads exactly the rows the screen is showing (after filters). Each
 * export is recorded in the audit log first; a role without reports.export
 * never sees the menu, and the database refuses the log entry anyway.
 */
export function ExportMenu<Row>({
  report,
  build,
  params = {},
  disabled,
  label = 'Export',
}: {
  report: string;
  /** Called on click so large row sets are only assembled when needed. */
  build: () => ExportSpec<Row> | Promise<ExportSpec<Row>>;
  params?: Record<string, unknown>;
  disabled?: boolean;
  label?: string;
}) {
  const { can } = useAccess();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  if (!can('reports.export')) return null;

  const run = async (format: ExportFormat, close: () => void) => {
    close();
    setBusy(true);
    try {
      const spec = await build();
      try {
        await logExport(report, format, spec.rows.length, params);
      } catch (err) {
        const e = toAdminError(err);
        // Missing migration: exporting still works, it just cannot be logged yet.
        if (e.kind !== 'missing_migration') throw e;
      }
      runExport(spec, format);
      if (format !== 'pdf')
        showToast(
          `Exported ${spec.rows.length.toLocaleString()} row${spec.rows.length === 1 ? '' : 's'}`,
          'success',
        );
    } catch (err) {
      showToast(`Export failed: ${toAdminError(err).message}`, 'error', 6000);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover
      label="Export"
      width="w-56"
      trigger={({ toggle, open }) => (
        <Button
          icon={<Download size={14} />}
          onClick={toggle}
          aria-expanded={open}
          aria-haspopup="dialog"
          loading={busy}
          disabled={disabled}
          data-testid={`export-${report}`}
        >
          {label}
        </Button>
      )}
    >
      {close => (
        <div>
          <MenuItem icon={<FileText size={14} />} onClick={() => run('csv', close)}>
            CSV (.csv)
          </MenuItem>
          <MenuItem icon={<FileSpreadsheet size={14} />} onClick={() => run('xlsx', close)}>
            Excel (.xlsx)
          </MenuItem>
          <MenuItem icon={<Printer size={14} />} onClick={() => run('pdf', close)}>
            PDF (print / save)
          </MenuItem>
        </div>
      )}
    </Popover>
  );
}
