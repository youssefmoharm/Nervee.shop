import { useState } from 'react';
import { INVENTORY_REASONS, catalog, type StockMode } from '../lib/api';
import { useAction } from '../lib/hooks';
import { ConfirmDialog, Field, Input, SegmentedControl, Select, Textarea } from './ui';

/**
 * One stock change through admin_adjust_inventory: the database writes the
 * ledger row (previous qty, new qty, admin, reason, note) in the same
 * transaction and refuses to take stock below zero.
 */
export function AdjustStockDialog({
  productId,
  productName,
  size,
  current,
  onClose,
  onDone,
}: {
  productId: string;
  productName: string;
  size: string;
  current: number;
  onClose: () => void;
  onDone: (newQuantity: number) => void;
}) {
  const { run, pending } = useAction();
  const [mode, setMode] = useState<StockMode>('add');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState<string>('restock');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const n = Number(qty);
  const valid = qty !== '' && Number.isInteger(n) && n >= 0 && (mode === 'set' || n > 0);
  const next = !valid ? null : mode === 'set' ? n : mode === 'add' ? current + n : current - n;

  const submit = async () => {
    if (!valid)
      return setError(
        mode === 'set' ? 'Enter a whole number, 0 or more.' : 'Enter a whole number above 0.',
      );
    if (next !== null && next < 0) return setError(`Only ${current} in stock.`);
    if (n > 100000) return setError('That quantity looks wrong (max 100,000).');
    setError(null);
    const result = await run(
      () =>
        catalog.adjust({ productId, size, mode, quantity: n, reason, note: note.trim() || null }),
      { success: `Stock for ${productName} (${size}) updated`, error: 'Stock change refused' },
    );
    if (result !== undefined) {
      onDone(next ?? current);
      onClose();
    }
  };

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      onConfirm={submit}
      pending={pending}
      tone="primary"
      title={`Adjust stock · ${productName} (${size})`}
      confirmLabel="Save stock change"
      body={
        <>
          Currently <strong className="text-admin-text">{current}</strong> available.
          {next !== null && next >= 0 && (
            <>
              {' '}
              After this change: <strong className="text-admin-text">{next}</strong>.
            </>
          )}
        </>
      }
    >
      <div className="space-y-3">
        <SegmentedControl<StockMode>
          label="Change type"
          value={mode}
          onChange={setMode}
          size="md"
          options={[
            { value: 'add', label: 'Add' },
            { value: 'remove', label: 'Remove' },
            { value: 'set', label: 'Set to' },
          ]}
        />
        <Field label="Quantity" htmlFor="adjust-qty" error={error} required>
          <Input
            id="adjust-qty"
            type="number"
            min={0}
            step={1}
            inputMode="numeric"
            value={qty}
            onChange={e => setQty(e.target.value)}
          />
        </Field>
        <Field label="Reason" htmlFor="adjust-reason" required>
          <Select id="adjust-reason" value={reason} onChange={e => setReason(e.target.value)}>
            {INVENTORY_REASONS.map(r => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Note (optional)"
          htmlFor="adjust-note"
          hint="Shown in the movement history, e.g. supplier invoice number."
        >
          <Textarea
            id="adjust-note"
            value={note}
            onChange={e => setNote(e.target.value)}
            maxLength={300}
            rows={2}
          />
        </Field>
      </div>
    </ConfirmDialog>
  );
}
