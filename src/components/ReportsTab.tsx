import { useMemo, useState } from 'react';
import { formatINR } from '../lib/ledgerMath';
import {
  computeBestSellingProducts,
  computeMostProfitableBatches,
  computeQuarterlyPerformance,
  computeRecipeMarginComparison,
  getCalendarQuarterKey,
} from '../lib/reportAnalytics';
import type { BatchRecord, Recipe, SaleRecord } from '../types/ledger';

interface ReportsTabProps {
  recipes: Recipe[];
  batches: BatchRecord[];
  sales: SaleRecord[];
}

export function ReportsTab({ recipes, batches, sales }: ReportsTabProps) {
  const quarterlyData = useMemo(
    () => computeQuarterlyPerformance(batches, sales),
    [batches, sales]
  );

  const [selectedQuarter, setSelectedQuarter] = useState<string>('all');

  const scopedBatches = useMemo(() => {
    if (selectedQuarter === 'all') return batches;
    return batches.filter((b) => getCalendarQuarterKey(b.createdAt).key === selectedQuarter);
  }, [batches, selectedQuarter]);

  const recipeMargins = useMemo(
    () => computeRecipeMarginComparison(recipes, scopedBatches),
    [recipes, scopedBatches]
  );

  const profitableBatches = useMemo(
    () => computeMostProfitableBatches(scopedBatches, 7),
    [scopedBatches]
  );

  const bestSellers = useMemo(
    () => computeBestSellingProducts(scopedBatches),
    [scopedBatches]
  );

  const maxBatchProfit = Math.max(
    1,
    ...profitableBatches.map((b) => Math.max(0, b.grossProfitInr))
  );

  const maxQuarterValue = Math.max(
    1,
    ...quarterlyData.flatMap((q) => [q.revenueInr, q.productionCostInr, q.grossProfitInr])
  );

  const topRecipe = recipeMargins[0];
  const topBatch = profitableBatches[0];
  const topSeller = bestSellers[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-[#1B1A17]">
            Margin &amp; Quarterly Performance Reports
          </h2>
          <p className="mt-1 text-sm text-[#57534A]">
            Compare gross margins across recipes, rank most profitable batches, and inspect
            quarterly sales momentum.
          </p>
        </div>

        <div
          role="group"
          aria-label="Filter reports by quarter"
          className="flex flex-wrap items-center gap-1 rounded-md bg-[#EFECE4] p-1"
        >
          <button
            type="button"
            onClick={() => setSelectedQuarter('all')}
            className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              selectedQuarter === 'all' ? 'bg-[#FAF8F4] text-[#1B1A17]' : 'text-[#57534A]'
            }`}
          >
            All Quarters
          </button>
          {quarterlyData.map((q) => (
            <button
              key={q.quarterKey}
              type="button"
              onClick={() => setSelectedQuarter(q.quarterKey)}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                selectedQuarter === q.quarterKey
                  ? 'bg-[#FAF8F4] text-[#1B1A17]'
                  : 'text-[#57534A]'
              }`}
            >
              {q.quarterLabel}
            </button>
          ))}
        </div>
      </div>

      {/* Executive Summary Strip */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-4">
          <p className="text-xs text-[#57534A]">Highest Margin Recipe</p>
          <p className="mt-1 truncate font-display text-lg font-semibold text-[#1B1A17]">
            {topRecipe ? topRecipe.recipeName : '—'}
          </p>
          <p className="mt-0.5 font-mono text-xs text-[#22643D] tabular-nums">
            {topRecipe
              ? `${(topRecipe.realizedAvgMarginPct || topRecipe.targetMarginPct).toFixed(1)}% gross margin`
              : 'No data'}
          </p>
        </div>

        <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-4">
          <p className="text-xs text-[#57534A]">Most Profitable Batch</p>
          <p className="mt-1 truncate font-display text-lg font-semibold text-[#1B1A17]">
            {topBatch ? `${topBatch.batchCode} · ${topBatch.productName}` : '—'}
          </p>
          <p className="mt-0.5 font-mono text-xs text-[#1E5B58] tabular-nums">
            {topBatch ? `${formatINR(topBatch.grossProfitInr)} gross profit` : 'No batches'}
          </p>
        </div>

        <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-4">
          <p className="text-xs text-[#57534A]">Best-Selling Product</p>
          <p className="mt-1 truncate font-display text-lg font-semibold text-[#1B1A17]">
            {topSeller ? topSeller.productName : '—'}
          </p>
          <p className="mt-0.5 font-mono text-xs text-[#1B1A17] tabular-nums">
            {topSeller
              ? `${topSeller.unitsSold} units sold · ${formatINR(topSeller.realizedRevenueInr, 0)}`
              : 'No sales'}
          </p>
        </div>
      </div>

      {/* Chart Row 1: Recipe Gross Margins + Most Profitable Batches */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Recipe Gross Margin Chart */}
        <section
          aria-label="Gross margins by recipe"
          className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-6"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#E5E0D5] pb-3">
            <div>
              <h3 className="font-display text-lg font-semibold text-[#1B1A17]">
                Gross Margin Across Recipes
              </h3>
              <p className="text-xs text-[#57534A]">
                Realized batch margin vs recipe target margin (%)
              </p>
            </div>
            <div className="flex items-center gap-4 text-[11px] text-[#57534A]">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 bg-[#1E5B58]" aria-hidden="true" />
                Realized
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 bg-[#C5BFA8]" aria-hidden="true" />
                Target
              </span>
            </div>
          </div>

          {recipeMargins.length === 0 ? (
            <p className="py-10 text-center text-sm text-[#57534A]">
              Create recipes and log batches to compare recipe gross margins.
            </p>
          ) : (
            <div className="mt-5 space-y-4">
              {recipeMargins.map((rec) => {
                const realizedW = Math.max(0, Math.min(100, rec.realizedAvgMarginPct));
                const targetW = Math.max(0, Math.min(100, rec.targetMarginPct));
                return (
                  <div key={rec.recipeName} className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-3 text-xs">
                      <span className="font-medium text-[#1B1A17] truncate">
                        {rec.recipeName}
                      </span>
                      <span className="font-mono text-[#1B1A17] tabular-nums shrink-0">
                        {rec.batchCount > 0 ? `${rec.realizedAvgMarginPct.toFixed(1)}%` : '—'}{' '}
                        <span className="text-[#57534A]">
                          (Target {rec.targetMarginPct.toFixed(1)}%)
                        </span>
                      </span>
                    </div>

                    <div className="space-y-1">
                      <div className="h-2.5 w-full overflow-hidden rounded-sm bg-[#EFECE4]">
                        <div
                          className="h-full bg-[#1E5B58] transition-all"
                          style={{ width: `${realizedW}%` }}
                          title={`Realized margin: ${rec.realizedAvgMarginPct.toFixed(1)}%`}
                        />
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[#EFECE4]">
                        <div
                          className="h-full bg-[#B9B29E]"
                          style={{ width: `${targetW}%` }}
                          title={`Target margin: ${rec.targetMarginPct.toFixed(1)}%`}
                        />
                      </div>
                    </div>

                    <p className="font-mono text-[11px] text-[#57534A] tabular-nums">
                      {rec.batchCount} batch{rec.batchCount === 1 ? '' : 'es'} ·{' '}
                      {rec.totalUnitsSold} sold · Profit {formatINR(rec.totalGrossProfitInr, 0)}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Most Profitable Batches Chart */}
        <section
          aria-label="Most profitable batches"
          className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-6"
        >
          <div className="border-b border-[#E5E0D5] pb-3">
            <h3 className="font-display text-lg font-semibold text-[#1B1A17]">
              Most Profitable Batches
            </h3>
            <p className="text-xs text-[#57534A]">
              Ranked by net gross profit in INR (Projected revenue minus ingredient &amp; waste cost)
            </p>
          </div>

          {profitableBatches.length === 0 ? (
            <p className="py-10 text-center text-sm text-[#57534A]">
              No batches in this quarter filter.
            </p>
          ) : (
            <div className="mt-5 space-y-3.5">
              {profitableBatches.map((batch) => {
                const widthPct = Math.max(
                  4,
                  Math.round((Math.max(0, batch.grossProfitInr) / maxBatchProfit) * 100)
                );
                return (
                  <div key={batch.batchId} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="truncate font-medium text-[#1B1A17]">
                        <span className="font-mono text-[#1E5B58]">{batch.batchCode}</span> ·{' '}
                        {batch.productName}
                      </span>
                      <span className="font-mono font-semibold text-[#1B1A17] tabular-nums shrink-0">
                        {formatINR(batch.grossProfitInr, 0)}{' '}
                        <span className="text-[#22643D]">({batch.grossMarginPct.toFixed(1)}%)</span>
                      </span>
                    </div>

                    <div className="h-3 w-full overflow-hidden rounded-sm bg-[#EFECE4]">
                      <div
                        className="h-full bg-[#1E5B58]"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Quarterly Performance SVG Comparison Chart */}
      <section
        aria-label="Quarterly performance comparison"
        className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-6"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-[#E5E0D5] pb-4">
          <div>
            <h3 className="font-display text-lg font-semibold text-[#1B1A17]">
              Quarterly Revenue, Cost &amp; Profit Comparison
            </h3>
            <p className="text-xs text-[#57534A]">
              Track seasonal shifts across quarters to identify peak demand and ingredient cost
              pressures
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#57534A]">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 bg-[#1B1A17]" aria-hidden="true" />
              Revenue
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 bg-[#C5BFA8]" aria-hidden="true" />
              Production Cost
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 bg-[#1E5B58]" aria-hidden="true" />
              Gross Profit
            </span>
          </div>
        </div>

        {quarterlyData.length === 0 ? (
          <p className="py-10 text-center text-sm text-[#57534A]">
            Log batches and sales to generate quarterly comparison charts.
          </p>
        ) : (
          <>
            <div className="mt-6 overflow-x-auto">
              <svg
                viewBox={`0 0 ${Math.max(520, quarterlyData.length * 160)} 230`}
                className="h-56 w-full min-w-[480px]"
                role="img"
                aria-label="Grouped bar chart comparing quarterly revenue, production cost, and gross profit in INR"
              >
                {/* Baseline gridlines */}
                {[0, 0.25, 0.5, 0.75, 1].map((step) => {
                  const y = 185 - step * 155;
                  return (
                    <g key={step}>
                      <line
                        x1="48"
                        y1={y}
                        x2={Math.max(500, quarterlyData.length * 160 - 20)}
                        y2={y}
                        stroke="#E5E0D5"
                        strokeWidth="1"
                      />
                      <text
                        x="42"
                        y={y + 4}
                        textAnchor="end"
                        fill="#57534A"
                        fontSize="10"
                        fontFamily="IBM Plex Mono, monospace"
                      >
                        {Math.round((maxQuarterValue * step) / 1000)}k
                      </text>
                    </g>
                  );
                })}

                {quarterlyData.map((q, idx) => {
                  const groupX = 74 + idx * 148;
                  const revH = Math.max(2, (q.revenueInr / maxQuarterValue) * 155);
                  const costH = Math.max(2, (q.productionCostInr / maxQuarterValue) * 155);
                  const profH = Math.max(2, (Math.max(0, q.grossProfitInr) / maxQuarterValue) * 155);

                  return (
                    <g key={q.quarterKey}>
                      <rect
                        x={groupX}
                        y={185 - revH}
                        width="24"
                        height={revH}
                        fill="#1B1A17"
                        rx="2"
                      />
                      <rect
                        x={groupX + 28}
                        y={185 - costH}
                        width="24"
                        height={costH}
                        fill="#C5BFA8"
                        rx="2"
                      />
                      <rect
                        x={groupX + 56}
                        y={185 - profH}
                        width="24"
                        height={profH}
                        fill="#1E5B58"
                        rx="2"
                      />
                      <text
                        x={groupX + 40}
                        y="204"
                        textAnchor="middle"
                        fill="#1B1A17"
                        fontSize="11"
                        fontWeight="600"
                        fontFamily="Plus Jakarta Sans, sans-serif"
                      >
                        {q.quarterLabel}
                      </text>
                      <text
                        x={groupX + 40}
                        y="220"
                        textAnchor="middle"
                        fill="#22643D"
                        fontSize="10"
                        fontFamily="IBM Plex Mono, monospace"
                      >
                        {q.grossMarginPct.toFixed(1)}% margin
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            <div className="mt-5 overflow-x-auto border-t border-[#E5E0D5] pt-4">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E5E0D5] text-[#57534A]">
                    <th className="py-2 font-medium">Quarter</th>
                    <th className="py-2 text-right font-medium">Batches</th>
                    <th className="py-2 text-right font-medium">Units Sold</th>
                    <th className="py-2 text-right font-medium">Revenue</th>
                    <th className="py-2 text-right font-medium">Cost</th>
                    <th className="py-2 text-right font-medium">Gross Profit</th>
                    <th className="py-2 text-right font-medium">Margin %</th>
                    <th className="py-2 pl-4 font-medium">Top Product</th>
                  </tr>
                </thead>
                <tbody>
                  {quarterlyData.map((q) => (
                    <tr key={q.quarterKey} className="border-b border-[#EFECE4] last:border-none">
                      <td className="py-2.5 font-semibold text-[#1B1A17]">{q.quarterLabel}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{q.batchCount}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{q.unitsSold}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">
                        {formatINR(q.revenueInr, 0)}
                      </td>
                      <td className="py-2.5 text-right font-mono text-[#57534A] tabular-nums">
                        {formatINR(q.productionCostInr, 0)}
                      </td>
                      <td className="py-2.5 text-right font-mono font-semibold text-[#1E5B58] tabular-nums">
                        {formatINR(q.grossProfitInr, 0)}
                      </td>
                      <td className="py-2.5 text-right font-mono font-semibold text-[#22643D] tabular-nums">
                        {q.grossMarginPct.toFixed(1)}%
                      </td>
                      <td className="py-2.5 pl-4 text-[#1B1A17]">{q.topProduct}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Best-Selling Products Leaderboard */}
      <section
        aria-label="Best-selling products leaderboard"
        className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-6"
      >
        <div className="border-b border-[#E5E0D5] pb-3">
          <h3 className="font-display text-lg font-semibold text-[#1B1A17]">
            Best-Selling Products Ranking
          </h3>
          <p className="text-xs text-[#57534A]">
            Sorted by total units sold in{' '}
            {selectedQuarter === 'all' ? 'all quarters' : selectedQuarter}
          </p>
        </div>

        {bestSellers.length === 0 ? (
          <p className="py-8 text-center text-sm text-[#57534A]">No product sales recorded yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-[#E5E0D5] text-xs text-[#57534A]">
                  <th className="py-2.5 font-medium">Product</th>
                  <th className="py-2.5 text-right font-medium">Batches</th>
                  <th className="py-2.5 text-right font-medium">Units Sold</th>
                  <th className="py-2.5 text-right font-medium">Sell-Through</th>
                  <th className="py-2.5 text-right font-medium">Realized Revenue</th>
                  <th className="py-2.5 text-right font-medium">Realized Profit</th>
                  <th className="py-2.5 text-right font-medium">Avg Margin</th>
                </tr>
              </thead>
              <tbody>
                {bestSellers.map((prod) => (
                  <tr key={prod.productName} className="border-b border-[#EFECE4] last:border-none">
                    <td className="py-3 font-medium text-[#1B1A17]">{prod.productName}</td>
                    <td className="py-3 text-right font-mono text-xs tabular-nums">
                      {prod.batchCount}
                    </td>
                    <td className="py-3 text-right font-mono font-semibold text-[#1B1A17] tabular-nums">
                      {prod.unitsSold} / {prod.sellableUnits}
                    </td>
                    <td className="py-3 text-right font-mono text-xs text-[#57534A] tabular-nums">
                      {prod.sellThroughPct.toFixed(0)}%
                    </td>
                    <td className="py-3 text-right font-mono text-[#1B1A17] tabular-nums">
                      {formatINR(prod.realizedRevenueInr, 0)}
                    </td>
                    <td className="py-3 text-right font-mono font-semibold text-[#1E5B58] tabular-nums">
                      {formatINR(prod.realizedProfitInr, 0)}
                    </td>
                    <td className="py-3 text-right font-mono font-semibold text-[#22643D] tabular-nums">
                      {prod.avgMarginPct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
