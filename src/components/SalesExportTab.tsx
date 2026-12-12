import { Download, Printer } from 'lucide-react';
import { buildBatchSummaryCsv, escapeCsvCell, formatINR } from '../lib/ledgerMath';
import type { BatchRecord, SaleRecord } from '../types/ledger';

interface SalesExportTabProps {
  sales: SaleRecord[];
  batches: BatchRecord[];
  kitchenName: string;
}

export function SalesExportTab({ sales, batches, kitchenName }: SalesExportTabProps) {
  const totalRevenue = sales.reduce((sum, s) => sum + s.totalRevenueInr, 0);
  const totalUnits = sales.reduce((sum, s) => sum + s.unitsSold, 0);

  const handleDownloadSalesCsv = () => {
    const headers = ['Date', 'Batch Code', 'Product', 'Channel', 'Units Sold', 'Unit Price (INR)', 'Total Revenue (INR)', 'Note'];
    const rows = sales.map((s) =>
      [
        s.soldAt,
        s.batchCode,
        s.productName,
        s.channel,
        s.unitsSold,
        s.unitPriceInr.toFixed(2),
        s.totalRevenueInr.toFixed(2),
        s.customerNote,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    const csv = [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `mapiledger-sales-${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDownloadBatchCsv = () => {
    const csv = buildBatchSummaryCsv(batches);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `mapiledger-daily-summary-${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <div>
          <h2 className="font-display text-2xl font-semibold text-[#1B1A17]">
            Sales Ledger &amp; Daily Summary Export
          </h2>
          <p className="mt-1 text-sm text-[#57534A]">
            Reconcile channel revenue against batch costs and export CSV or print-ready sheets.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={handleDownloadSalesCsv}
            disabled={sales.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#CCC5B6] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#1B1A17] hover:bg-[#EFECE4] disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export Sales CSV</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadBatchCsv}
            disabled={batches.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#CCC5B6] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#1B1A17] hover:bg-[#EFECE4] disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export Batch Margins CSV</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#1E5B58] px-4 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Print Daily Summary</span>
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-5 print-sheet">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E5E0D5] pb-4">
          <div>
            <p className="text-xs text-[#57534A]">Daily Counter &amp; Channel Statement</p>
            <h3 className="font-display text-lg font-semibold text-[#1B1A17]">{kitchenName}</h3>
          </div>
          <div className="flex gap-6 text-right">
            <div>
              <p className="text-xs text-[#57534A]">Units Sold</p>
              <p className="font-mono text-lg font-semibold text-[#1B1A17] tabular-nums">
                {totalUnits}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#57534A]">Gross Sales Revenue</p>
              <p className="font-mono text-lg font-semibold text-[#22643D] tabular-nums">
                {formatINR(totalRevenue)}
              </p>
            </div>
          </div>
        </div>

        {sales.length === 0 ? (
          <p className="py-8 text-center text-sm text-[#57534A]">
            No sales recorded yet. Use the Sell button on any logged batch to record counter or
            delivery orders.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#DDD7CA] text-xs text-[#57534A]">
                  <th className="py-2.5 font-medium">Batch</th>
                  <th className="py-2.5 font-medium">Product</th>
                  <th className="py-2.5 font-medium">Channel</th>
                  <th className="py-2.5 text-right font-medium">Units</th>
                  <th className="py-2.5 text-right font-medium">Rate</th>
                  <th className="py-2.5 text-right font-medium">Revenue</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((sale) => (
                  <tr key={sale.id} className="border-b border-[#EFECE4] last:border-none">
                    <td className="py-2.5 font-mono text-xs text-[#1E5B58] tabular-nums">
                      {sale.batchCode}
                    </td>
                    <td className="py-2.5 font-medium text-[#1B1A17]">
                      {sale.productName}
                      {sale.customerNote && (
                        <span className="block text-xs font-normal text-[#57534A]">
                          {sale.customerNote}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-xs text-[#57534A]">{sale.channel}</td>
                    <td className="py-2.5 text-right font-mono text-[#1B1A17] tabular-nums">
                      {sale.unitsSold}
                    </td>
                    <td className="py-2.5 text-right font-mono text-[#57534A] tabular-nums">
                      {formatINR(sale.unitPriceInr)}
                    </td>
                    <td className="py-2.5 text-right font-mono font-semibold text-[#1B1A17] tabular-nums">
                      {formatINR(sale.totalRevenueInr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
