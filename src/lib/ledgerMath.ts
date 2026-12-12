import type { IngredientUnit } from '../types/ledger';

export interface IngredientDeductionInput {
  ingredientId: number;
  ingredientName: string;
  unit: IngredientUnit;
  currentStockQty: number;
  lowStockThreshold: number;
  unitCostInr: number;
  baseQty: number;
  wastePct: number;
}

export interface ComputedDeductionLine {
  ingredientId: number;
  ingredientName: string;
  unit: IngredientUnit;
  baseQty: number;
  wasteQty: number;
  totalDeductedQty: number;
  remainingStockQty: number;
  unitCostInr: number;
  lineCostInr: number;
  isLowStock: boolean;
  isInsufficient: boolean;
}

export interface BatchEconomicsInput {
  lines: IngredientDeductionInput[];
  unitsProduced: number;
  unitsDamaged: number;
  sellingPricePerUnitInr: number;
}

export interface BatchEconomicsResult {
  deductions: ComputedDeductionLine[];
  totalCostInr: number;
  sellableUnits: number;
  costPerUnitInr: number;
  projectedRevenueInr: number;
  grossProfitInr: number;
  grossMarginPct: number;
  hasInsufficientStock: boolean;
  insufficientItems: string[];
  lowStockWarnings: string[];
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function roundQty(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

export function calculateStockDeductions(
  lines: IngredientDeductionInput[]
): ComputedDeductionLine[] {
  return lines.map((line) => {
    const safeBase = Math.max(0, Number.isFinite(line.baseQty) ? line.baseQty : 0);
    const safeWastePct = Math.max(0, Math.min(100, Number.isFinite(line.wastePct) ? line.wastePct : 0));
    const wasteQty = roundQty(safeBase * (safeWastePct / 100));
    const totalDeductedQty = roundQty(safeBase + wasteQty);
    const remainingStockQty = roundQty(line.currentStockQty - totalDeductedQty);
    const lineCostInr = roundMoney(totalDeductedQty * Math.max(0, line.unitCostInr));

    return {
      ingredientId: line.ingredientId,
      ingredientName: line.ingredientName,
      unit: line.unit,
      baseQty: roundQty(safeBase),
      wasteQty,
      totalDeductedQty,
      remainingStockQty,
      unitCostInr: roundMoney(line.unitCostInr),
      lineCostInr,
      isLowStock:
        line.lowStockThreshold > 0 &&
        remainingStockQty >= 0 &&
        remainingStockQty <= line.lowStockThreshold,
      isInsufficient: remainingStockQty < -1e-6,
    };
  });
}

export function calculateBatchEconomics(
  input: BatchEconomicsInput
): BatchEconomicsResult {
  const deductions = calculateStockDeductions(input.lines);
  const totalCostInr = roundMoney(
    deductions.reduce((sum, item) => sum + item.lineCostInr, 0)
  );
  const safeProduced = Math.max(0, Math.floor(input.unitsProduced));
  const safeDamaged = Math.max(0, Math.min(safeProduced, Math.floor(input.unitsDamaged)));
  const sellableUnits = Math.max(0, safeProduced - safeDamaged);
  const sellingPrice = Math.max(0, Number.isFinite(input.sellingPricePerUnitInr) ? input.sellingPricePerUnitInr : 0);

  const costPerUnitInr = sellableUnits > 0 ? roundMoney(totalCostInr / sellableUnits) : 0;
  const projectedRevenueInr = roundMoney(sellableUnits * sellingPrice);
  const grossProfitInr = roundMoney(projectedRevenueInr - totalCostInr);
  const grossMarginPct =
    projectedRevenueInr > 0
      ? roundMoney((grossProfitInr / projectedRevenueInr) * 100)
      : 0;

  const insufficientItems = deductions
    .filter((d) => d.isInsufficient)
    .map((d) => d.ingredientName);

  const lowStockWarnings = deductions
    .filter((d) => d.isLowStock)
    .map((d) => d.ingredientName);

  return {
    deductions,
    totalCostInr,
    sellableUnits,
    costPerUnitInr,
    projectedRevenueInr,
    grossProfitInr,
    grossMarginPct,
    hasInsufficientStock: insufficientItems.length > 0,
    insufficientItems,
    lowStockWarnings,
  };
}

export function formatINR(amount: number, decimals = 2): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(safe);
}

export function escapeCsvCell(raw: string | number | null | undefined): string {
  const str = String(raw ?? '');
  const sanitized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(sanitized)) {
    return `"${sanitized.replace(/"/g, '""')}"`;
  }
  return sanitized;
}

export function buildBatchSummaryCsv(
  batches: Array<{
    batchCode: string;
    productName: string;
    unitsProduced: number;
    unitsDamaged: number;
    sellableUnits: number;
    unitsSold: number;
    totalCostInr: number;
    costPerUnitInr: number;
    sellingPricePerUnitInr: number;
    projectedRevenueInr: number;
    actualRevenueInr: number;
    grossMarginPct: number;
    createdAt: string;
  }>
): string {
  const headers = [
    'Batch Code',
    'Product',
    'Produced',
    'Cracked/Waste',
    'Sellable Units',
    'Units Sold',
    'Total Cost (INR)',
    'Unit Cost (INR)',
    'Selling Price (INR)',
    'Projected Revenue (INR)',
    'Actual Sales Revenue (INR)',
    'Gross Margin (%)',
    'Logged At',
  ];

  const rows = batches.map((b) =>
    [
      b.batchCode,
      b.productName,
      b.unitsProduced,
      b.unitsDamaged,
      b.sellableUnits,
      b.unitsSold,
      b.totalCostInr.toFixed(2),
      b.costPerUnitInr.toFixed(2),
      b.sellingPricePerUnitInr.toFixed(2),
      b.projectedRevenueInr.toFixed(2),
      b.actualRevenueInr.toFixed(2),
      b.grossMarginPct.toFixed(2),
      b.createdAt,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
}
