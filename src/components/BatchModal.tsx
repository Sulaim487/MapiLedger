import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { calculateBatchEconomics, formatINR } from '../lib/ledgerMath';
import type { Ingredient, Recipe } from '../types/ledger';

interface BatchModalProps {
  open: boolean;
  initialRecipe: Recipe | null;
  ingredients: Ingredient[];
  recipes: Recipe[];
  onClose: () => void;
  onCommitted: (warnings: string[]) => Promise<void>;
  onRequireUpgrade: (reason: string) => void;
}

export function BatchModal({
  open,
  initialRecipe,
  ingredients,
  recipes,
  onClose,
  onCommitted,
  onRequireUpgrade,
}: BatchModalProps) {
  const [recipeId, setRecipeId] = useState<number | null>(null);
  const [productName, setProductName] = useState('');
  const [unitsProduced, setUnitsProduced] = useState('24');
  const [unitsDamaged, setUnitsDamaged] = useState('0');
  const [unitLabel, setUnitLabel] = useState('tubs');
  const [sellingPrice, setSellingPrice] = useState('220');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Array<{ ingredientId: number; quantity: number; wastePct: number }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const target = initialRecipe ?? recipes[0] ?? null;
    if (target) {
      setRecipeId(target.id);
      setProductName(target.name);
      setUnitsProduced(String(target.yieldUnits));
      setUnitsDamaged('0');
      setUnitLabel(target.yieldUnitLabel);
      setSellingPrice(String(target.defaultSellingPriceInr));
      setNotes('');
      setLines(
        target.items.map((item) => ({
          ingredientId: item.ingredientId,
          quantity: item.quantity,
          wastePct: item.wastePct,
        }))
      );
    } else if (ingredients[0]) {
      setRecipeId(null);
      setProductName('Custom Kitchen Batch');
      setUnitsProduced('20');
      setUnitsDamaged('0');
      setUnitLabel('units');
      setSellingPrice('180');
      setNotes('');
      setLines([{ ingredientId: ingredients[0].id, quantity: 1, wastePct: 2 }]);
    }
  }, [open, initialRecipe, recipes, ingredients]);

  const economics = useMemo(() => {
    const mapped = lines
      .map((line) => {
        const ing = ingredients.find((i) => i.id === line.ingredientId);
        if (!ing) return null;
        return {
          ingredientId: ing.id,
          ingredientName: ing.name,
          unit: ing.unit,
          currentStockQty: ing.stockQty,
          lowStockThreshold: ing.lowStockThreshold,
          unitCostInr: ing.unitCostInr,
          baseQty: line.quantity,
          wastePct: line.wastePct,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return calculateBatchEconomics({
      lines: mapped,
      unitsProduced: Number(unitsProduced) || 0,
      unitsDamaged: Number(unitsDamaged) || 0,
      sellingPricePerUnitInr: Number(sellingPrice) || 0,
    });
  }, [lines, ingredients, unitsProduced, unitsDamaged, sellingPrice]);

  if (!open) return null;

  const handleSelectRecipe = (idStr: string) => {
    if (!idStr) {
      setRecipeId(null);
      return;
    }
    const rec = recipes.find((r) => r.id === Number(idStr));
    if (!rec) return;
    setRecipeId(rec.id);
    setProductName(rec.name);
    setUnitsProduced(String(rec.yieldUnits));
    setUnitLabel(rec.yieldUnitLabel);
    setSellingPrice(String(rec.defaultSellingPriceInr));
    setLines(
      rec.items.map((i) => ({
        ingredientId: i.ingredientId,
        quantity: i.quantity,
        wastePct: i.wastePct,
      }))
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (lines.length === 0) {
      setError('Add at least one consumed ingredient.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.createBatch({
        recipeId,
        productName: productName.trim(),
        unitsProduced: Number(unitsProduced),
        unitsDamaged: Number(unitsDamaged),
        unitLabel: unitLabel.trim(),
        sellingPricePerUnitInr: Number(sellingPrice),
        notes: notes.trim(),
        ingredients: lines,
      });
      await onCommitted(res.lowStockWarnings);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PLAN_LIMIT_REACHED') {
        onClose();
        onRequireUpgrade(err.message);
      } else {
        setError(err instanceof ApiError ? err.message : 'Unable to commit batch.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B1A17]/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="log-batch-title"
    >
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-6 shadow-lg">
        <div className="flex items-start justify-between border-b border-[#E5E0D5] pb-4">
          <div>
            <p className="text-xs font-medium text-[#57534A]">Atomic Stock Deduction</p>
            <h2 id="log-batch-title" className="mt-1 font-display text-2xl font-semibold text-[#1B1A17]">
              Log Production Batch
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close batch modal"
            className="rounded p-1.5 text-[#57534A] hover:bg-[#EFECE4] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="batch-recipe" className="block text-xs font-medium text-[#1B1A17]">
                Load from Recipe
              </label>
              <select
                id="batch-recipe"
                value={recipeId ?? ''}
                onChange={(e) => handleSelectRecipe(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17]"
              >
                <option value="">Custom Batch (Manual Ingredients)</option>
                {recipes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.yieldUnits} {r.yieldUnitLabel})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="batch-product" className="block text-xs font-medium text-[#1B1A17]">
                Product / Batch Name
              </label>
              <input
                id="batch-product"
                type="text"
                required
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <label htmlFor="batch-produced" className="block text-xs font-medium text-[#1B1A17]">
                Units Produced
              </label>
              <input
                id="batch-produced"
                type="number"
                min="1"
                required
                value={unitsProduced}
                onChange={(e) => setUnitsProduced(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 font-mono text-sm text-[#1B1A17] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="batch-damaged" className="block text-xs font-medium text-[#1B1A17]">
                Cracked / Spoiled
              </label>
              <input
                id="batch-damaged"
                type="number"
                min="0"
                required
                value={unitsDamaged}
                onChange={(e) => setUnitsDamaged(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 font-mono text-sm text-[#1B1A17] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="batch-label" className="block text-xs font-medium text-[#1B1A17]">
                Unit Label
              </label>
              <input
                id="batch-label"
                type="text"
                required
                value={unitLabel}
                onChange={(e) => setUnitLabel(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17]"
              />
            </div>
            <div>
              <label htmlFor="batch-price" className="block text-xs font-medium text-[#1B1A17]">
                Sell Price (INR)
              </label>
              <input
                id="batch-price"
                type="number"
                step="0.5"
                min="0"
                required
                value={sellingPrice}
                onChange={(e) => setSellingPrice(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 font-mono text-sm text-[#1B1A17] tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#1B1A17]">
                Ingredients to Deduct Atomically
              </span>
              <button
                type="button"
                onClick={() => {
                  if (ingredients[0]) {
                    setLines((prev) => [
                      ...prev,
                      { ingredientId: ingredients[0].id, quantity: 1, wastePct: 2 },
                    ]);
                  }
                }}
                className="text-xs font-semibold text-[#1E5B58] hover:underline cursor-pointer"
              >
                + Add Ingredient
              </button>
            </div>

            {lines.map((line, idx) => {
              const ing = ingredients.find((i) => i.id === line.ingredientId);
              const ded = economics.deductions[idx];
              return (
                <div
                  key={idx}
                  className="grid grid-cols-1 gap-2.5 rounded-md border border-[#E5E0D5] bg-[#F7F4EE] p-3 sm:grid-cols-12 sm:items-end"
                >
                  <div className="sm:col-span-5">
                    <label
                      htmlFor={`batch-ing-${idx}`}
                      className="block text-[11px] text-[#57534A]"
                    >
                      Ingredient (Available: {ing?.stockQty ?? 0} {ing?.unit})
                    </label>
                    <select
                      id={`batch-ing-${idx}`}
                      value={line.ingredientId}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, ingredientId: val } : row))
                        );
                      }}
                      className="mt-1 w-full rounded border border-[#CCC5B6] bg-[#FAF8F4] px-2.5 py-1.5 text-xs text-[#1B1A17]"
                    >
                      {ingredients.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} ({item.stockQty} {item.unit})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-3">
                    <label
                      htmlFor={`batch-qty-${idx}`}
                      className="block text-[11px] text-[#57534A]"
                    >
                      Base Qty ({ing?.unit})
                    </label>
                    <input
                      id={`batch-qty-${idx}`}
                      type="number"
                      step="0.001"
                      min="0.001"
                      required
                      value={line.quantity}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, quantity: val } : row))
                        );
                      }}
                      className="mt-1 w-full rounded border border-[#CCC5B6] bg-[#FAF8F4] px-2.5 py-1.5 font-mono text-xs text-[#1B1A17] tabular-nums"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label
                      htmlFor={`batch-waste-${idx}`}
                      className="block text-[11px] text-[#57534A]"
                    >
                      Waste % {ded ? `(Deduct ${ded.totalDeductedQty})` : ''}
                    </label>
                    <input
                      id={`batch-waste-${idx}`}
                      type="number"
                      step="0.5"
                      min="0"
                      max="50"
                      value={line.wastePct}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, wastePct: val } : row))
                        );
                      }}
                      className="mt-1 w-full rounded border border-[#CCC5B6] bg-[#FAF8F4] px-2.5 py-1.5 font-mono text-xs text-[#1B1A17] tabular-nums"
                    />
                  </div>

                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      aria-label={`Remove batch line ${idx + 1}`}
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="rounded p-1.5 text-[#57534A] hover:bg-[#EFECE4] hover:text-[#B91C1C] cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div>
            <label htmlFor="batch-notes" className="block text-xs font-medium text-[#1B1A17]">
              Shift Notes (optional)
            </label>
            <input
              id="batch-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Oven temperature, chilled time, or breakage notes"
              className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17]"
            />
          </div>

          <div className="grid grid-cols-2 gap-4 rounded-md border border-[#DDD7CA] bg-[#EFECE4]/60 p-4 sm:grid-cols-4">
            <div>
              <p className="text-[11px] text-[#57534A]">Total Batch Cost</p>
              <p className="font-mono text-sm font-semibold text-[#1B1A17] tabular-nums">
                {formatINR(economics.totalCostInr)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#57534A]">Cost / Sellable Unit</p>
              <p className="font-mono text-sm font-semibold text-[#1B1A17] tabular-nums">
                {formatINR(economics.costPerUnitInr)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#57534A]">Projected Revenue</p>
              <p className="font-mono text-sm font-semibold text-[#1B1A17] tabular-nums">
                {formatINR(economics.projectedRevenueInr)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#57534A]">Gross Margin</p>
              <p className="font-mono text-sm font-semibold text-[#22643D] tabular-nums">
                {economics.grossMarginPct.toFixed(1)}%
              </p>
            </div>
          </div>

          {economics.hasInsufficientStock && (
            <div role="alert" className="flex items-center gap-2 rounded-md border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-3 py-2.5 text-xs text-[#B91C1C]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                Insufficient pantry stock for: {economics.insufficientItems.join(', ')}.
              </span>
            </div>
          )}

          {!economics.hasInsufficientStock && economics.lowStockWarnings.length > 0 && (
            <div className="flex items-center gap-2 rounded-md border border-[#A16207]/30 bg-[#A16207]/10 px-3 py-2.5 text-xs text-[#A16207]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                Will trigger low-stock warning for: {economics.lowStockWarnings.join(', ')}.
              </span>
            </div>
          )}

          {error && (
            <p role="alert" className="rounded border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-3 py-2 text-xs text-[#B91C1C]">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-3 border-t border-[#E5E0D5] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[#CCC5B6] px-4 py-2 text-xs font-medium text-[#1B1A17] hover:bg-[#EFECE4] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || economics.hasInsufficientStock}
              className="rounded-md bg-[#1E5B58] px-5 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Committing...' : 'Confirm & Deduct Stock'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
