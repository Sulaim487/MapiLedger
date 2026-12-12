import { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Minus, Plus } from 'lucide-react';
import { calculateBatchEconomics, formatINR } from '../lib/ledgerMath';

interface EditorialHeroProps {
  onOpenWorkspace: () => void;
  onTryDemo: () => void;
}

interface HeroPreset {
  id: string;
  name: string;
  batchCode: string;
  unitLabel: string;
  defaultProduced: number;
  defaultDamaged: number;
  defaultPrice: number;
  lines: Array<{
    ingredientId: number;
    ingredientName: string;
    unit: 'kg' | 'g' | 'L' | 'pcs';
    currentStockQty: number;
    lowStockThreshold: number;
    unitCostInr: number;
    baseQty: number;
    wastePct: number;
  }>;
}

const HERO_PRESETS: HeroPreset[] = [
  {
    id: 'tres-leches',
    name: 'Cardamom Pistachio Tres Leches',
    batchCode: 'ML-2401',
    unitLabel: 'tubs',
    defaultProduced: 48,
    defaultDamaged: 3,
    defaultPrice: 220,
    lines: [
      {
        ingredientId: 1,
        ingredientName: 'Refined Bakery Flour',
        unit: 'kg',
        currentStockQty: 28,
        lowStockThreshold: 5,
        unitCostInr: 58,
        baseQty: 4.0,
        wastePct: 3,
      },
      {
        ingredientId: 2,
        ingredientName: 'Fine Castor Sugar',
        unit: 'kg',
        currentStockQty: 19,
        lowStockThreshold: 4,
        unitCostInr: 64,
        baseQty: 1.8,
        wastePct: 2,
      },
      {
        ingredientId: 3,
        ingredientName: 'Fresh Dairy Cream (25%)',
        unit: 'L',
        currentStockQty: 14,
        lowStockThreshold: 4,
        unitCostInr: 240,
        baseQty: 4.2,
        wastePct: 4,
      },
      {
        ingredientId: 4,
        ingredientName: 'Pistachio & Green Cardamom',
        unit: 'g',
        currentStockQty: 1400,
        lowStockThreshold: 300,
        unitCostInr: 2.1,
        baseQty: 275,
        wastePct: 4,
      },
      {
        ingredientId: 5,
        ingredientName: 'Kraft Bake Tubs (250 ml)',
        unit: 'pcs',
        currentStockQty: 220,
        lowStockThreshold: 60,
        unitCostInr: 14.5,
        baseQty: 48,
        wastePct: 4,
      },
    ],
  },
  {
    id: 'kaapi-tiramisu',
    name: 'Filter Kaapi Tiramisu',
    batchCode: 'ML-2402',
    unitLabel: 'tubs',
    defaultProduced: 36,
    defaultDamaged: 1,
    defaultPrice: 245,
    lines: [
      {
        ingredientId: 11,
        ingredientName: 'Artisanal Cream Cheese',
        unit: 'kg',
        currentStockQty: 9,
        lowStockThreshold: 2,
        unitCostInr: 780,
        baseQty: 2.4,
        wastePct: 3,
      },
      {
        ingredientId: 12,
        ingredientName: 'Fresh Dairy Cream',
        unit: 'L',
        currentStockQty: 14,
        lowStockThreshold: 4,
        unitCostInr: 240,
        baseQty: 2.8,
        wastePct: 3,
      },
      {
        ingredientId: 13,
        ingredientName: 'Chikmagalur Espresso Decoction',
        unit: 'L',
        currentStockQty: 4.8,
        lowStockThreshold: 1.2,
        unitCostInr: 390,
        baseQty: 1.6,
        wastePct: 5,
      },
      {
        ingredientId: 14,
        ingredientName: 'Kraft Bake Tubs (250 ml)',
        unit: 'pcs',
        currentStockQty: 220,
        lowStockThreshold: 60,
        unitCostInr: 14.5,
        baseQty: 36,
        wastePct: 3,
      },
    ],
  },
  {
    id: 'mango-basque',
    name: 'Alphonso Mango Basque Slice',
    batchCode: 'ML-2403',
    unitLabel: 'slices',
    defaultProduced: 24,
    defaultDamaged: 0,
    defaultPrice: 260,
    lines: [
      {
        ingredientId: 21,
        ingredientName: 'Artisanal Cream Cheese',
        unit: 'kg',
        currentStockQty: 9,
        lowStockThreshold: 2,
        unitCostInr: 780,
        baseQty: 2.8,
        wastePct: 3,
      },
      {
        ingredientId: 22,
        ingredientName: 'Ratnagiri Alphonso Pulp',
        unit: 'kg',
        currentStockQty: 8.5,
        lowStockThreshold: 2,
        unitCostInr: 310,
        baseQty: 1.9,
        wastePct: 4,
      },
      {
        ingredientId: 23,
        ingredientName: 'Fine Castor Sugar',
        unit: 'kg',
        currentStockQty: 19,
        lowStockThreshold: 4,
        unitCostInr: 64,
        baseQty: 1.1,
        wastePct: 2,
      },
    ],
  },
];

const EASE_OUT = [0.16, 1, 0.3, 1] as const;

export function EditorialHero({ onOpenWorkspace, onTryDemo }: EditorialHeroProps) {
  const prefersReduced = useReducedMotion();
  const [selectedPresetId, setSelectedPresetId] = useState<string>(HERO_PRESETS[0].id);
  const preset = useMemo(
    () => HERO_PRESETS.find((p) => p.id === selectedPresetId) ?? HERO_PRESETS[0],
    [selectedPresetId]
  );

  const [unitsDamaged, setUnitsDamaged] = useState<number>(preset.defaultDamaged);
  const [sellingPrice, setSellingPrice] = useState<number>(preset.defaultPrice);

  const handleSelectPreset = (next: HeroPreset) => {
    setSelectedPresetId(next.id);
    setUnitsDamaged(next.defaultDamaged);
    setSellingPrice(next.defaultPrice);
  };

  const economics = useMemo(
    () =>
      calculateBatchEconomics({
        lines: preset.lines,
        unitsProduced: preset.defaultProduced,
        unitsDamaged,
        sellingPricePerUnitInr: sellingPrice,
      }),
    [preset, unitsDamaged, sellingPrice]
  );

  const fadeProps = (delay: number) =>
    prefersReduced
      ? {}
      : {
          initial: { opacity: 0, y: 14 },
          animate: { opacity: 1, y: 0 },
          transition: { duration: 0.48, delay, ease: EASE_OUT },
        };

  return (
    <section id="top" className="border-b border-[#DDD7CA] bg-[#F7F4EE]">
      <div className="mx-auto grid max-w-[1280px] grid-cols-1 items-stretch gap-10 px-6 py-14 lg:grid-cols-12 lg:py-20">
        {/* Left column: Editorial Value Proposition */}
        <div className="flex flex-col justify-between lg:col-span-6">
          <div>
            <motion.p
              {...fadeProps(0)}
              className="text-xs font-medium tracking-wide text-[#57534A]"
            >
              Small-Batch Kitchen Accounting · Built for INR Margins
            </motion.p>

            <motion.h1
              {...fadeProps(0.06)}
              className="mt-4 font-display text-[clamp(2.25rem,4.1vw,3.65rem)] font-semibold leading-[1.08] tracking-tight text-[#1B1A17] [text-wrap:balance]"
            >
              Know the exact rupee cost and margin of every tray before it leaves the oven.
            </motion.h1>

            <motion.p
              {...fadeProps(0.12)}
              className="mt-6 max-w-xl text-base leading-relaxed text-[#57534A]"
            >
              MapiLedger replaces scattered kitchen notebooks with an atomic stock and batch-yield
              ledger. Track ingredient spoilage in grams and litres, convert morning prep notes into
              structured entries, and guard gross margin across every bake.
            </motion.p>

            <motion.div
              {...fadeProps(0.18)}
              className="mt-8 flex flex-wrap items-center gap-4"
            >
              <button
                type="button"
                onClick={onOpenWorkspace}
                className="inline-flex items-center gap-2 rounded-md bg-[#1E5B58] px-6 py-3 text-sm font-semibold text-[#FAF8F4] transition-colors hover:bg-[#164644] cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E5B58]"
              >
                <span>Open Live Ledger</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onTryDemo}
                className="inline-flex items-center rounded-md border border-[#CCC5B6] bg-[#FAF8F4] px-5 py-3 text-sm font-medium text-[#1B1A17] transition-colors hover:bg-[#EFECE4] cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E5B58]"
              >
                Explore Seeded Bakery
              </button>
            </motion.div>
          </div>

          <motion.div
            {...fadeProps(0.24)}
            className="mt-12 grid grid-cols-3 gap-6 border-t border-[#DDD7CA] pt-6"
          >
            <div>
              <p className="text-xs text-[#57534A]">Stock Deduction</p>
              <p className="mt-1 font-mono text-lg font-medium text-[#1B1A17] tabular-nums">
                Atomic TX
              </p>
            </div>
            <div>
              <p className="text-xs text-[#57534A]">Waste Allowance</p>
              <p className="mt-1 font-mono text-lg font-medium text-[#1B1A17] tabular-nums">
                Per-SKU %
              </p>
            </div>
            <div>
              <p className="text-xs text-[#57534A]">Unit Accounting</p>
              <p className="mt-1 font-mono text-lg font-medium text-[#1B1A17] tabular-nums">
                INR (₹)
              </p>
            </div>
          </motion.div>
        </div>

        {/* Right column: Interactive Batch-Margin Preview Ledger */}
        <motion.div
          id="ledger-preview"
          {...(prefersReduced
            ? {}
            : {
                initial: { opacity: 0, y: 18 },
                animate: { opacity: 1, y: 0 },
                transition: { duration: 0.55, delay: 0.14, ease: EASE_OUT },
              })}
          className="lg:col-span-6"
        >
          <div className="flex h-full flex-col justify-between rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-6">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E0D5] pb-4">
                <div>
                  <p className="text-xs font-medium text-[#57534A]">
                    Interactive Batch Sheet · {preset.batchCode}
                  </p>
                  <h2 className="mt-0.5 font-display text-xl font-semibold text-[#1B1A17]">
                    {preset.name}
                  </h2>
                </div>

                <div
                  role="tablist"
                  aria-label="Preview batch recipes"
                  className="flex items-center gap-1 rounded-md bg-[#EFECE4] p-1"
                >
                  {HERO_PRESETS.map((item) => {
                    const active = item.id === preset.id;
                    const shortLabel =
                      item.id === 'tres-leches'
                        ? 'Tres Leches'
                        : item.id === 'kaapi-tiramisu'
                          ? 'Kaapi'
                          : 'Basque';
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => handleSelectPreset(item)}
                        className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-[#FAF8F4] text-[#1B1A17] shadow-xs'
                            : 'text-[#57534A] hover:text-[#1B1A17]'
                        }`}
                      >
                        {shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Staggered Ledger-Row Reveal */}
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E5E0D5] text-[#57534A]">
                      <th className="py-2 font-medium">Ingredient</th>
                      <th className="py-2 text-right font-medium">Net + Waste</th>
                      <th className="py-2 text-right font-medium">Rate</th>
                      <th className="py-2 text-right font-medium">Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {economics.deductions.map((row, idx) => (
                      <motion.tr
                        key={`${preset.id}-${row.ingredientId}`}
                        {...(prefersReduced
                          ? {}
                          : {
                              initial: { opacity: 0, x: -6 },
                              animate: { opacity: 1, x: 0 },
                              transition: {
                                duration: 0.3,
                                delay: 0.08 + idx * 0.04,
                                ease: EASE_OUT,
                              },
                            })}
                        className="border-b border-[#EFECE4] last:border-none"
                      >
                        <td className="py-2.5 font-medium text-[#1B1A17]">
                          {row.ingredientName}
                        </td>
                        <td className="py-2.5 text-right font-mono text-[#57534A] tabular-nums">
                          {row.totalDeductedQty} {row.unit}
                        </td>
                        <td className="py-2.5 text-right font-mono text-[#57534A] tabular-nums">
                          {formatINR(row.unitCostInr)}
                        </td>
                        <td className="py-2.5 text-right font-mono font-medium text-[#1B1A17] tabular-nums">
                          {formatINR(row.lineCostInr)}
                        </td>
                      </motion.tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Interactive Controls & Live Margin Readout */}
            <div className="mt-5 border-t border-[#E5E0D5] pt-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="flex items-center justify-between rounded-md border border-[#E5E0D5] bg-[#F7F4EE] px-3 py-2">
                  <div>
                    <span className="block text-[11px] text-[#57534A]">
                      Cracked / Spoiled ({preset.defaultProduced} made)
                    </span>
                    <span className="font-mono text-sm font-medium text-[#1B1A17] tabular-nums">
                      {unitsDamaged} {preset.unitLabel}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="Decrease cracked units"
                      onClick={() => setUnitsDamaged((v) => Math.max(0, v - 1))}
                      className="flex h-7 w-7 items-center justify-center rounded border border-[#DDD7CA] bg-[#FAF8F4] text-[#1B1A17] hover:bg-[#EFECE4] cursor-pointer"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Increase cracked units"
                      onClick={() =>
                        setUnitsDamaged((v) => Math.min(preset.defaultProduced - 1, v + 1))
                      }
                      className="flex h-7 w-7 items-center justify-center rounded border border-[#DDD7CA] bg-[#FAF8F4] text-[#1B1A17] hover:bg-[#EFECE4] cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-md border border-[#E5E0D5] bg-[#F7F4EE] px-3 py-2">
                  <div>
                    <label
                      htmlFor="hero-selling-price"
                      className="block text-[11px] text-[#57534A]"
                    >
                      Selling Price / {preset.unitLabel.slice(0, -1)}
                    </label>
                    <span className="font-mono text-sm font-medium text-[#1B1A17] tabular-nums">
                      {formatINR(sellingPrice, 0)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="Decrease selling price by 10 rupees"
                      onClick={() => setSellingPrice((p) => Math.max(50, p - 10))}
                      className="flex h-7 w-7 items-center justify-center rounded border border-[#DDD7CA] bg-[#FAF8F4] text-[#1B1A17] hover:bg-[#EFECE4] cursor-pointer"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Increase selling price by 10 rupees"
                      onClick={() => setSellingPrice((p) => Math.min(1500, p + 10))}
                      className="flex h-7 w-7 items-center justify-center rounded border border-[#DDD7CA] bg-[#FAF8F4] text-[#1B1A17] hover:bg-[#EFECE4] cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-4 border-t border-[#E5E0D5] pt-4 sm:grid-cols-4">
                <div>
                  <p className="text-[11px] text-[#57534A]">Batch Cost</p>
                  <p className="mt-0.5 font-mono text-sm font-semibold text-[#1B1A17] tabular-nums">
                    {formatINR(economics.totalCostInr)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#57534A]">Unit Cost ({economics.sellableUnits})</p>
                  <p className="mt-0.5 font-mono text-sm font-semibold text-[#1B1A17] tabular-nums">
                    {formatINR(economics.costPerUnitInr)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#57534A]">Gross Revenue</p>
                  <p className="mt-0.5 font-mono text-sm font-semibold text-[#1B1A17] tabular-nums">
                    {formatINR(economics.projectedRevenueInr, 0)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#57534A]">Gross Margin</p>
                  <p
                    className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                      economics.grossMarginPct >= 45
                        ? 'text-[#22643D]'
                        : economics.grossMarginPct >= 25
                          ? 'text-[#A16207]'
                          : 'text-[#B91C1C]'
                    }`}
                  >
                    {economics.grossMarginPct.toFixed(1)}%
                  </p>
                </div>
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
