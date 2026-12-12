import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  Mail,
  Plus,
  Printer,
  Settings2,
  ShoppingBag,
} from 'lucide-react';
import { buildBatchSummaryCsv, formatINR } from '../lib/ledgerMath';
import type { BatchRecord, Ingredient, StockAlert, UserProfile } from '../types/ledger';

interface BatchLedgerTabProps {
  batches: BatchRecord[];
  ingredients: Ingredient[];
  alerts: StockAlert[];
  user: UserProfile;
  lowStockBanner: string[];
  onOpenNewBatch: () => void;
  onRecordSale: (batch: BatchRecord) => void;
  onAcknowledgeAlert: (id: number) => Promise<void>;
  onAcknowledgeAllAlerts: () => Promise<void>;
  onUpdateAlertSettings: (payload: {
    alertEmail: string;
    emailAlertsEnabled: boolean;
  }) => Promise<void>;
}

const EMAIL_STATUS_COPY: Record<StockAlert['emailStatus'], string> = {
  sent: 'Email sent',
  logged_preview: 'Email queued in outbox',
  disabled: 'Email paused',
  failed: 'Email delivery failed',
};

export function BatchLedgerTab({
  batches,
  ingredients,
  alerts,
  user,
  lowStockBanner,
  onOpenNewBatch,
  onRecordSale,
  onAcknowledgeAlert,
  onAcknowledgeAllAlerts,
  onUpdateAlertSettings,
}: BatchLedgerTabProps) {
  const [search, setSearch] = useState('');
  const [showAlertSettings, setShowAlertSettings] = useState(false);
  const [alertEmailInput, setAlertEmailInput] = useState(user.alertEmail || user.email);
  const [emailEnabledInput, setEmailEnabledInput] = useState(user.emailAlertsEnabled);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [previewAlertId, setPreviewAlertId] = useState<number | null>(null);
  const [ackingId, setAckingId] = useState<number | 'all' | null>(null);

  const totalCost = batches.reduce((s, b) => s + b.totalCostInr, 0);
  const totalActualRev = batches.reduce((s, b) => s + b.actualRevenueInr, 0);
  const totalProjectedRev = batches.reduce((s, b) => s + b.projectedRevenueInr, 0);
  const blendedMargin =
    totalProjectedRev > 0 ? ((totalProjectedRev - totalCost) / totalProjectedRev) * 100 : 0;
  const lowStockItems = ingredients.filter(
    (i) => i.lowStockThreshold > 0 && i.stockQty <= i.lowStockThreshold
  );
  const unacknowledgedAlerts = alerts.filter((a) => !a.acknowledged);

  const filtered = batches.filter(
    (b) =>
      b.productName.toLowerCase().includes(search.toLowerCase()) ||
      b.batchCode.toLowerCase().includes(search.toLowerCase())
  );

  const handleDownloadCsv = () => {
    const csv = buildBatchSummaryCsv(batches);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `mapiledger-batches-${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setSettingsError(null);
    setSettingsSavedMsg(null);
    setSavingSettings(true);
    try {
      await onUpdateAlertSettings({
        alertEmail: alertEmailInput.trim(),
        emailAlertsEnabled: emailEnabledInput,
      });
      setSettingsSavedMsg(
        emailEnabledInput
          ? `Alerts active for ${alertEmailInput.trim()}`
          : 'Email notifications paused (dashboard alerts remain active)'
      );
      setShowAlertSettings(false);
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Unable to save alert settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <div>
          <h2 className="font-display text-2xl font-semibold text-[#1B1A17]">
            Production &amp; Margin Ledger
          </h2>
          <p className="mt-1 text-sm text-[#57534A]">
            Batch yields, true unit cost after waste, realized sales, and gross margin in INR.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleDownloadCsv}
            disabled={batches.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#CCC5B6] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#1B1A17] hover:bg-[#EFECE4] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#CCC5B6] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#1B1A17] hover:bg-[#EFECE4] whitespace-nowrap cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Print Summary</span>
          </button>

          <button
            type="button"
            onClick={onOpenNewBatch}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#1E5B58] px-4 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] whitespace-nowrap cursor-pointer"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Log Batch</span>
          </button>
        </div>
      </div>

      {/* Dashboard Low-Stock & Email Alert Center */}
      <section
        aria-label="Low-stock and email alert center"
        className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] px-5 py-4 no-print"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {unacknowledgedAlerts.length > 0 || lowStockItems.length > 0 ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#A16207]" aria-hidden="true" />
            ) : (
              <Mail className="h-4 w-4 shrink-0 text-[#1E5B58]" aria-hidden="true" />
            )}
            <div>
              <h3 className="text-sm font-semibold text-[#1B1A17]">
                {unacknowledgedAlerts.length > 0
                  ? `Low-Stock Alerts (${unacknowledgedAlerts.length} unacknowledged)`
                  : lowStockItems.length > 0
                    ? `Low-Stock Watch (${lowStockItems.length} SKU${lowStockItems.length === 1 ? '' : 's'} below minimum)`
                    : 'Minimum Stock Alerts Nominal'}
              </h3>
              <p className="text-xs text-[#57534A]">
                {user.emailAlertsEnabled
                  ? `Automatic reorder emails route to ${user.alertEmail || user.email} when batches drop stock to minimum.`
                  : 'Email dispatch paused — threshold breaches still surface here on your ledger.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {unacknowledgedAlerts.length > 0 && (
              <button
                type="button"
                disabled={ackingId !== null}
                onClick={async () => {
                  setAckingId('all');
                  try {
                    await onAcknowledgeAllAlerts();
                  } finally {
                    setAckingId(null);
                  }
                }}
                className="inline-flex items-center gap-1 rounded border border-[#CCC5B6] bg-[#F7F4EE] px-2.5 py-1.5 text-xs font-medium text-[#1B1A17] hover:bg-[#EFECE4] disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Acknowledge All</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setAlertEmailInput(user.alertEmail || user.email);
                setEmailEnabledInput(user.emailAlertsEnabled);
                setSettingsError(null);
                setSettingsSavedMsg(null);
                setShowAlertSettings((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 rounded border border-[#CCC5B6] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#1B1A17] hover:bg-[#EFECE4] whitespace-nowrap cursor-pointer"
            >
              <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Alert Email Settings</span>
            </button>
          </div>
        </div>

        {settingsSavedMsg && (
          <p role="status" className="mt-2.5 text-xs font-medium text-[#22643D]">
            {settingsSavedMsg}
          </p>
        )}

        {showAlertSettings && (
          <form
            onSubmit={handleSaveSettings}
            className="mt-4 border-t border-[#E5E0D5] pt-4"
          >
            {settingsError && (
              <p role="alert" className="mb-3 text-xs text-[#B91C1C]">
                {settingsError}
              </p>
            )}
            <div className="flex flex-wrap items-end gap-4">
              <div className="min-w-[220px] flex-1">
                <label htmlFor="alert-email-input" className="block text-xs font-medium text-[#1B1A17]">
                  Alert Recipient Email
                </label>
                <input
                  id="alert-email-input"
                  type="email"
                  required
                  value={alertEmailInput}
                  onChange={(e) => setAlertEmailInput(e.target.value)}
                  className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-1.5 text-sm text-[#1B1A17] focus:border-[#1E5B58] focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-2 py-2 text-xs text-[#1B1A17] cursor-pointer">
                <input
                  type="checkbox"
                  checked={emailEnabledInput}
                  onChange={(e) => setEmailEnabledInput(e.target.checked)}
                  className="h-4 w-4 accent-[#1E5B58]"
                />
                <span>Send email when stock crosses minimum</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAlertSettings(false)}
                  className="rounded-md border border-[#CCC5B6] px-3 py-1.5 text-xs font-medium text-[#1B1A17] hover:bg-[#EFECE4] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="rounded-md bg-[#1E5B58] px-3.5 py-1.5 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] disabled:opacity-60 cursor-pointer"
                >
                  {savingSettings ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            </div>
          </form>
        )}

        {unacknowledgedAlerts.length > 0 ? (
          <div className="mt-3 divide-y divide-[#EFECE4] border-t border-[#E5E0D5]">
            {unacknowledgedAlerts.map((alert) => {
              const isPreviewOpen = previewAlertId === alert.id;
              return (
                <div key={alert.id} className="py-3 first:pt-3 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#1B1A17]">
                        {alert.ingredientName}{' '}
                        <span className="font-mono font-normal text-[#A16207] tabular-nums">
                          ({alert.remainingQty} {alert.unit} left / min {alert.minThreshold} {alert.unit})
                        </span>
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#57534A]">
                        Triggered by batch{' '}
                        <span className="font-mono font-medium text-[#1E5B58]">
                          {alert.batchCode}
                        </span>{' '}
                        · {EMAIL_STATUS_COPY[alert.emailStatus]}
                        {alert.recipientEmail ? ` (${alert.recipientEmail})` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {alert.emailBody && (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewAlertId(isPreviewOpen ? null : alert.id)
                          }
                          className="rounded border border-[#CCC5B6] bg-[#F7F4EE] px-2.5 py-1 text-[11px] font-medium text-[#1B1A17] hover:bg-[#EFECE4] whitespace-nowrap cursor-pointer"
                        >
                          {isPreviewOpen ? 'Hide Email' : 'Preview Email'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={ackingId === alert.id}
                        aria-label={`Acknowledge alert for '${alert.ingredientName}'`}
                        onClick={async () => {
                          setAckingId(alert.id);
                          try {
                            await onAcknowledgeAlert(alert.id);
                          } finally {
                            setAckingId(null);
                          }
                        }}
                        className="rounded border border-[#CCC5B6] bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-medium text-[#1B1A17] hover:bg-[#EFECE4] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                      >
                        Acknowledge
                      </button>
                    </div>
                  </div>

                  {isPreviewOpen && (
                    <div className="mt-2.5 border-t border-[#EFECE4] pt-2.5 text-xs text-[#1B1A17]">
                      <p className="font-semibold">Subject: {alert.emailSubject}</p>
                      <pre className="mt-1.5 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-[#57534A]">
                        {alert.emailBody}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (lowStockBanner.length > 0 || lowStockItems.length > 0) && (
          <div className="mt-3 border-t border-[#E5E0D5] pt-2.5 text-xs text-[#A16207]">
            <span className="font-semibold">Below minimum level: </span>
            <span>
              {(lowStockBanner.length > 0
                ? lowStockBanner
                : lowStockItems.map(
                    (i) => `${i.name} (${i.stockQty} / min ${i.lowStockThreshold} ${i.unit})`
                  )
              ).join(' · ')}
            </span>
          </div>
        )}
      </section>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-4">
          <p className="text-xs text-[#57534A]">Total Batch Spend</p>
          <p className="mt-1 font-mono text-xl font-semibold text-[#1B1A17] tabular-nums">
            {formatINR(totalCost)}
          </p>
        </div>
        <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-4">
          <p className="text-xs text-[#57534A]">Realized Sales</p>
          <p className="mt-1 font-mono text-xl font-semibold text-[#1B1A17] tabular-nums">
            {formatINR(totalActualRev)}
          </p>
        </div>
        <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-4">
          <p className="text-xs text-[#57534A]">Blended Gross Margin</p>
          <p className="mt-1 font-mono text-xl font-semibold text-[#22643D] tabular-nums">
            {blendedMargin.toFixed(1)}%
          </p>
        </div>
        <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-4">
          <p className="text-xs text-[#57534A]">Low-Stock SKUs</p>
          <p
            className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
              lowStockItems.length > 0 ? 'text-[#A16207]' : 'text-[#22643D]'
            }`}
          >
            {lowStockItems.length} {lowStockItems.length > 0 ? 'reorder' : 'nominal'}
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between gap-4 no-print">
        <p className="text-xs text-[#57534A]">
          Showing {filtered.length} of {batches.length} logged batches
        </p>
        <div className="w-64">
          <label htmlFor="batch-search" className="sr-only">
            Search batches
          </label>
          <input
            id="batch-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search batch code or item..."
            className="w-full rounded-md border border-[#CCC5B6] bg-[#FAF8F4] px-3 py-1.5 text-sm text-[#1B1A17] focus:border-[#1E5B58] focus:outline-none"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-10 text-center">
          <p className="font-display text-lg font-semibold text-[#1B1A17]">No batches logged yet</p>
          <p className="mt-1 text-sm text-[#57534A]">
            Log your first production batch to deduct stock atomically and compute INR unit costs.
          </p>
          <button
            type="button"
            onClick={onOpenNewBatch}
            className="mt-4 rounded-md bg-[#1E5B58] px-4 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] cursor-pointer"
          >
            Log First Batch
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] print-sheet">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead>
              <tr className="border-b border-[#DDD7CA] bg-[#EFECE4]/60 text-xs text-[#57534A]">
                <th className="px-4 py-3 font-medium whitespace-nowrap">Batch</th>
                <th className="px-4 py-3 font-medium">Product</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Sellable / Made</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Sold</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Batch Cost</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Unit Cost</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Sell Price</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Margin</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap no-print">Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((batch) => {
                const remaining = batch.sellableUnits - batch.unitsSold;
                return (
                  <tr
                    key={batch.id}
                    className="border-b border-[#EFECE4] last:border-none hover:bg-[#F7F4EE]/60"
                  >
                    <td className="px-4 py-3 font-mono text-xs font-medium text-[#1E5B58] tabular-nums whitespace-nowrap">
                      {batch.batchCode}
                    </td>
                    <td className="px-4 py-3">
                      <span className="block font-medium text-[#1B1A17]">
                        {batch.productName}
                      </span>
                      {batch.notes && (
                        <span className="block text-xs text-[#57534A]">{batch.notes}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-[#1B1A17] tabular-nums">
                      {batch.sellableUnits} / {batch.unitsProduced} {batch.unitLabel}
                      {batch.unitsDamaged > 0 && (
                        <span className="block text-[11px] text-[#A16207]">
                          -{batch.unitsDamaged} cracked
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-[#1B1A17] tabular-nums">
                      {batch.unitsSold} / {batch.sellableUnits}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[#1B1A17] tabular-nums">
                      {formatINR(batch.totalCostInr)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[#57534A] tabular-nums">
                      {formatINR(batch.costPerUnitInr)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[#1B1A17] tabular-nums">
                      {formatINR(batch.sellingPricePerUnitInr)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-[#22643D] tabular-nums">
                      {batch.grossMarginPct.toFixed(1)}%
                    </td>
                    <td className="px-4 py-3 text-right no-print">
                      <button
                        type="button"
                        disabled={remaining <= 0}
                        onClick={() => onRecordSale(batch)}
                        aria-label={`Record sale for '${batch.batchCode}'`}
                        className="inline-flex items-center gap-1 rounded border border-[#CCC5B6] bg-[#FAF8F4] px-2.5 py-1 text-xs font-medium text-[#1B1A17] hover:bg-[#EFECE4] disabled:opacity-45 whitespace-nowrap cursor-pointer"
                      >
                        <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{remaining > 0 ? 'Sell' : 'Sold out'}</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
