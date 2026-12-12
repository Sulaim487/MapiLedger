import { roundMoney } from './ledgerMath';
import type { BatchRecord, Recipe, SaleRecord } from '../types/ledger';

export interface RecipeMarginSummary {
  recipeId: number | null;
  recipeName: string;
  category: string;
  targetMarginPct: number;
  realizedAvgMarginPct: number;
  batchCount: number;
  totalUnitsSold: number;
  totalGrossProfitInr: number;
  totalRevenueInr: number;
}

export interface ProfitableBatchItem {
  batchId: number;
  batchCode: string;
  productName: string;
  grossProfitInr: number;
  projectedRevenueInr: number;
  actualRevenueInr: number;
  totalCostInr: number;
  grossMarginPct: number;
  unitsSold: number;
  sellableUnits: number;
  createdAt: string;
}

export interface QuarterlyPerformancePoint {
  quarterKey: string;
  quarterLabel: string;
  batchCount: number;
  unitsProduced: number;
  unitsSold: number;
  productionCostInr: number;
  revenueInr: number;
  grossProfitInr: number;
  grossMarginPct: number;
  topProduct: string;
}

export interface BestSellingProductItem {
  productName: string;
  batchCount: number;
  sellableUnits: number;
  unitsSold: number;
  sellThroughPct: number;
  realizedRevenueInr: number;
  allocatedCostInr: number;
  realizedProfitInr: number;
  avgMarginPct: number;
}

export function getCalendarQuarterKey(isoDate: string): { key: string; label: string } {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) {
    return { key: '2026-Q4', label: 'Q4 2026' };
  }
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth(); // 0..11
  const q = Math.floor(month / 3) + 1;
  return {
    key: `${year}-Q${q}`,
    label: `Q${q} ${year}`,
  };
}

export function computeRecipeMarginComparison(
  recipes: Recipe[],
  batches: BatchRecord[]
): RecipeMarginSummary[] {
  const byKey = new Map<string, RecipeMarginSummary>();

  for (const r of recipes) {
    byKey.set(`recipe:${r.id}`, {
      recipeId: r.id,
      recipeName: r.name,
      category: r.category,
      targetMarginPct: roundMoney(r.estimatedMarginPct),
      realizedAvgMarginPct: 0,
      batchCount: 0,
      totalUnitsSold: 0,
      totalGrossProfitInr: 0,
      totalRevenueInr: 0,
    });
  }

  for (const b of batches) {
    const key = b.recipeId ? `recipe:${b.recipeId}` : `name:${b.productName.toLowerCase()}`;
    const existing = byKey.get(key) ?? {
      recipeId: b.recipeId,
      recipeName: b.productName,
      category: 'Custom Batch',
      targetMarginPct: roundMoney(b.grossMarginPct),
      realizedAvgMarginPct: 0,
      batchCount: 0,
      totalUnitsSold: 0,
      totalGrossProfitInr: 0,
      totalRevenueInr: 0,
    };

    const batchRev = b.projectedRevenueInr;
    const batchProfit = roundMoney(batchRev - b.totalCostInr);

    existing.batchCount += 1;
    existing.totalUnitsSold += b.unitsSold;
    existing.totalRevenueInr = roundMoney(existing.totalRevenueInr + batchRev);
    existing.totalGrossProfitInr = roundMoney(existing.totalGrossProfitInr + batchProfit);
    existing.realizedAvgMarginPct =
      existing.totalRevenueInr > 0
        ? roundMoney((existing.totalGrossProfitInr / existing.totalRevenueInr) * 100)
        : 0;

    byKey.set(key, existing);
  }

  return Array.from(byKey.values()).sort(
    (a, b) => b.realizedAvgMarginPct - a.realizedAvgMarginPct || b.targetMarginPct - a.targetMarginPct
  );
}

export function computeMostProfitableBatches(
  batches: BatchRecord[],
  limit = 8
): ProfitableBatchItem[] {
  return batches
    .map((b) => ({
      batchId: b.id,
      batchCode: b.batchCode,
      productName: b.productName,
      grossProfitInr: roundMoney(b.projectedRevenueInr - b.totalCostInr),
      projectedRevenueInr: roundMoney(b.projectedRevenueInr),
      actualRevenueInr: roundMoney(b.actualRevenueInr),
      totalCostInr: roundMoney(b.totalCostInr),
      grossMarginPct: roundMoney(b.grossMarginPct),
      unitsSold: b.unitsSold,
      sellableUnits: b.sellableUnits,
      createdAt: b.createdAt,
    }))
    .sort((a, b) => b.grossProfitInr - a.grossProfitInr)
    .slice(0, limit);
}

export function computeQuarterlyPerformance(
  batches: BatchRecord[],
  sales: SaleRecord[]
): QuarterlyPerformancePoint[] {
  const buckets = new Map<
    string,
    {
      label: string;
      batchCount: number;
      unitsProduced: number;
      unitsSold: number;
      productionCostInr: number;
      projectedRevenueInr: number;
      salesRevenueInr: number;
      productSoldCounts: Map<string, number>;
    }
  >();

  const ensureBucket = (key: string, label: string) => {
    let b = buckets.get(key);
    if (!b) {
      b = {
        label,
        batchCount: 0,
        unitsProduced: 0,
        unitsSold: 0,
        productionCostInr: 0,
        projectedRevenueInr: 0,
        salesRevenueInr: 0,
        productSoldCounts: new Map(),
      };
      buckets.set(key, b);
    }
    return b;
  };

  for (const batch of batches) {
    const q = getCalendarQuarterKey(batch.createdAt);
    const bucket = ensureBucket(q.key, q.label);
    bucket.batchCount += 1;
    bucket.unitsProduced += batch.sellableUnits;
    bucket.productionCostInr = roundMoney(bucket.productionCostInr + batch.totalCostInr);
    bucket.projectedRevenueInr = roundMoney(bucket.projectedRevenueInr + batch.projectedRevenueInr);
    if (sales.length === 0) {
      bucket.unitsSold += batch.unitsSold;
      bucket.salesRevenueInr = roundMoney(bucket.salesRevenueInr + batch.actualRevenueInr);
      bucket.productSoldCounts.set(
        batch.productName,
        (bucket.productSoldCounts.get(batch.productName) ?? 0) + batch.unitsSold
      );
    }
  }

  for (const sale of sales) {
    const q = getCalendarQuarterKey(sale.soldAt);
    const bucket = ensureBucket(q.key, q.label);
    bucket.unitsSold += sale.unitsSold;
    bucket.salesRevenueInr = roundMoney(bucket.salesRevenueInr + sale.totalRevenueInr);
    bucket.productSoldCounts.set(
      sale.productName,
      (bucket.productSoldCounts.get(sale.productName) ?? 0) + sale.unitsSold
    );
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, data]) => {
      const revenueInr =
        data.salesRevenueInr > 0 ? data.salesRevenueInr : data.projectedRevenueInr;
      const grossProfitInr = roundMoney(revenueInr - data.productionCostInr);
      const grossMarginPct =
        revenueInr > 0 ? roundMoney((grossProfitInr / revenueInr) * 100) : 0;

      let topProduct = '—';
      let topQty = -1;
      for (const [prod, qty] of data.productSoldCounts.entries()) {
        if (qty > topQty) {
          topQty = qty;
          topProduct = prod;
        }
      }

      return {
        quarterKey: key,
        quarterLabel: data.label,
        batchCount: data.batchCount,
        unitsProduced: data.unitsProduced,
        unitsSold: data.unitsSold,
        productionCostInr: data.productionCostInr,
        revenueInr,
        grossProfitInr,
        grossMarginPct,
        topProduct,
      };
    });
}

export function computeBestSellingProducts(
  batches: BatchRecord[]
): BestSellingProductItem[] {
  const byProduct = new Map<
    string,
    {
      batchCount: number;
      sellableUnits: number;
      unitsSold: number;
      realizedRevenueInr: number;
      allocatedCostInr: number;
      marginSum: number;
    }
  >();

  for (const b of batches) {
    const prev = byProduct.get(b.productName) ?? {
      batchCount: 0,
      sellableUnits: 0,
      unitsSold: 0,
      realizedRevenueInr: 0,
      allocatedCostInr: 0,
      marginSum: 0,
    };

    const soldCost = roundMoney(b.costPerUnitInr * b.unitsSold);
    prev.batchCount += 1;
    prev.sellableUnits += b.sellableUnits;
    prev.unitsSold += b.unitsSold;
    prev.realizedRevenueInr = roundMoney(prev.realizedRevenueInr + b.actualRevenueInr);
    prev.allocatedCostInr = roundMoney(prev.allocatedCostInr + soldCost);
    prev.marginSum += b.grossMarginPct;

    byProduct.set(b.productName, prev);
  }

  return Array.from(byProduct.entries())
    .map(([productName, d]) => ({
      productName,
      batchCount: d.batchCount,
      sellableUnits: d.sellableUnits,
      unitsSold: d.unitsSold,
      sellThroughPct:
        d.sellableUnits > 0 ? roundMoney((d.unitsSold / d.sellableUnits) * 100) : 0,
      realizedRevenueInr: d.realizedRevenueInr,
      allocatedCostInr: d.allocatedCostInr,
      realizedProfitInr: roundMoney(d.realizedRevenueInr - d.allocatedCostInr),
      avgMarginPct: d.batchCount > 0 ? roundMoney(d.marginSum / d.batchCount) : 0,
    }))
    .sort((a, b) => b.unitsSold - a.unitsSold || b.realizedRevenueInr - a.realizedRevenueInr);
}
