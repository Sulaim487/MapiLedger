import type { PlanTier } from '../types/ledger';

export interface PlanDefinition {
  id: PlanTier;
  name: string;
  audience: string;
  monthlyPriceInr: number;
  monthlyPricePaise: number;
  limits: {
    maxIngredients: number;
    maxRecipes: number;
    maxBatchesPerMonth: number;
    maxAiParsesPerMonth: number;
  };
  limitRows: Array<{ label: string; value: string }>;
}

export const PLAN_CATALOG: Record<PlanTier, PlanDefinition> = {
  starter: {
    id: 'starter',
    name: 'Starter Counter',
    audience: 'For home bakers & weekend pop-ups',
    monthlyPriceInr: 0,
    monthlyPricePaise: 0,
    limits: {
      maxIngredients: 12,
      maxRecipes: 4,
      maxBatchesPerMonth: 20,
      maxAiParsesPerMonth: 10,
    },
    limitRows: [
      { label: 'Active ingredients', value: '12 SKUs' },
      { label: 'Batch recipes', value: '4 recipes' },
      { label: 'Monthly batch logs', value: '20 batches / mo' },
      { label: 'AI note parses', value: '10 parses / mo' },
      { label: 'CSV & print summaries', value: 'Included' },
    ],
  },
  artisan: {
    id: 'artisan',
    name: 'Artisan Kitchen',
    audience: 'For daily patisseries, mithai & cloud kitchens',
    monthlyPriceInr: 799,
    monthlyPricePaise: 79900,
    limits: {
      maxIngredients: 100,
      maxRecipes: 30,
      maxBatchesPerMonth: 300,
      maxAiParsesPerMonth: 150,
    },
    limitRows: [
      { label: 'Active ingredients', value: '100 SKUs' },
      { label: 'Batch recipes', value: '30 recipes' },
      { label: 'Monthly batch logs', value: '300 batches / mo' },
      { label: 'AI note parses', value: '150 parses / mo' },
      { label: 'CSV & print summaries', value: 'Included' },
    ],
  },
  bakehouse: {
    id: 'bakehouse',
    name: 'Roastery & Bakehouse',
    audience: 'For multi-shift cafes & wholesale commissaries',
    monthlyPriceInr: 2499,
    monthlyPricePaise: 249900,
    limits: {
      maxIngredients: 10000,
      maxRecipes: 1000,
      maxBatchesPerMonth: 10000,
      maxAiParsesPerMonth: 1000,
    },
    limitRows: [
      { label: 'Active ingredients', value: 'Unlimited SKUs' },
      { label: 'Batch recipes', value: 'Unlimited recipes' },
      { label: 'Monthly batch logs', value: 'Unlimited batches' },
      { label: 'AI note parses', value: '1,000 parses / mo' },
      { label: 'CSV & print summaries', value: 'Included' },
    ],
  },
};

export function getPlanDefinition(tier: PlanTier): PlanDefinition {
  return PLAN_CATALOG[tier] ?? PLAN_CATALOG.starter;
}
