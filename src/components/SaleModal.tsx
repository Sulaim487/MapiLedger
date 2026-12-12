import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { formatINR } from '../lib/ledgerMath';
import type { BatchRecord } from '../types/ledger';

interface SaleModalProps {
  batch: BatchRecord | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function SaleModal({ batch, onClose, onSaved }: SaleModalProps) {
  const [unitsSold, setUnitsSold] = useState('1');
  const [unitPriceInr, setUnitPriceInr] = useState('');
  const [channel, setChannel] = useState('Cafe Counter');
  const [customerNote, setCustomerNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!batch) return;
    const remaining = Math.max(1, batch.sellableUnits - batch.unitsSold);
    setUnitsSold(String(Math.min(6, remaining)));
    setUnitPriceInr(String(batch.sellingPricePerUnitInr));
    setChannel('Cafe Counter');
    setCustomerNote('');
    setError(null);
  }, [batch]);

  if (!batch) return null;
  const remaining = Math.max(0, batch.sellableUnits - batch.unitsSold);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createSale({
        batchId: batch.id,
        unitsSold: Number(unitsSold),
        unitPriceInr: Number(unitPriceInr),
        channel: channel.trim(),
        customerNote: customerNote.trim(),
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to record sale.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B1A17]/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-sale-title"
    >
      <div className="w-full max-w-md rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-6 shadow-lg">
        <div className="flex items-start justify-between border-b border-[#E5E0D5] pb-4">
          <div>
            <p className="text-xs font-medium text-[#57534A]">
              {batch.batchCode} · {remaining} {batch.unitLabel} unsold
            </p>
            <h2 id="record-sale-title" className="mt-1 font-display text-xl font-semibold text-[#1B1A17]">
              Record Sale: {batch.productName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close record sale dialog"
            className="rounded p-1.5 text-[#57534A] hover:bg-[#EFECE4] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="sale-units" className="block text-xs font-medium text-[#1B1A17]">
                Units Sold
              </label>
              <input
                id="sale-units"
                type="number"
                min="1"
                max={remaining}
                required
                value={unitsSold}
                onChange={(e) => setUnitsSold(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 font-mono text-sm text-[#1B1A17] tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="sale-price" className="block text-xs font-medium text-[#1B1A17]">
                Unit Price (INR)
              </label>
              <input
                id="sale-price"
                type="number"
                step="0.5"
                min="0"
                required
                value={unitPriceInr}
                onChange={(e) => setUnitPriceInr(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 font-mono text-sm text-[#1B1A17] tabular-nums"
              />
            </div>
          </div>

          <div>
            <label htmlFor="sale-channel" className="block text-xs font-medium text-[#1B1A17]">
              Sales Channel
            </label>
            <select
              id="sale-channel"
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
              className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17]"
            >
              <option value="Cafe Counter">Cafe Counter</option>
              <option value="Direct WhatsApp Preorders">Direct WhatsApp Preorders</option>
              <option value="Swiggy / Zomato">Swiggy / Zomato</option>
              <option value="Corporate / Catering">Corporate / Catering</option>
            </select>
          </div>

          <div>
            <label htmlFor="sale-note" className="block text-xs font-medium text-[#1B1A17]">
              Customer / Order Note (optional)
            </label>
            <input
              id="sale-note"
              type="text"
              value={customerNote}
              onChange={(e) => setCustomerNote(e.target.value)}
              placeholder="e.g. Evening counter pickup"
              className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17]"
            />
          </div>

          <div className="rounded-md border border-[#E5E0D5] bg-[#EFECE4]/60 px-3 py-2.5 text-xs">
            <span className="text-[#57534A]">Sale Total: </span>
            <span className="font-mono font-semibold text-[#1B1A17] tabular-nums">
              {formatINR((Number(unitsSold) || 0) * (Number(unitPriceInr) || 0))}
            </span>
          </div>

          {error && (
            <p role="alert" className="rounded border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-3 py-2 text-xs text-[#B91C1C]">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[#CCC5B6] px-4 py-2 text-xs font-medium text-[#1B1A17] hover:bg-[#EFECE4] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || remaining === 0}
              className="rounded-md bg-[#1E5B58] px-4 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Recording...' : 'Record Sale'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
