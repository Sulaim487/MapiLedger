import { useState, type FormEvent } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { calculateBatchEconomics, formatINR } from '../lib/ledgerMath';
import type { Ingredient, Recipe } from '../types/ledger';

interface RecipesTabProps {
  recipes: Recipe[];
  ingredients: Ingredient[];
  onRefresh: () => Promise<void>;
  onLogBatchFromRecipe: (recipe: Recipe) => void;
  onSimulateRecipe?: (recipe: Recipe) => void;
  onRequireUpgrade: (reason: string) => void;
}

export function RecipesTab({
  recipes,
  ingredients,
  onRefresh,
  onLogBatchFromRecipe,
  onSimulateRecipe,
  onRequireUpgrade,
}: RecipesTabProps) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Patisserie');
  const [yieldUnits, setYieldUnits] = useState('24');
  const [yieldUnitLabel, setYieldUnitLabel] = useState('tubs');
  const [sellingPrice, setSellingPrice] = useState('220');
  const [defaultWastePct, setDefaultWastePct] = useState('3');
  const [items, setItems] = useState<Array<{ ingredientId: number; quantity: number; wastePct: number }>>(
    []
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openNewRecipe = () => {
    const firstIng = ingredients[0];
    setName('');
    setCategory('Patisserie');
    setYieldUnits('24');
    setYieldUnitLabel('tubs');
    setSellingPrice('220');
    setDefaultWastePct('3');
    setItems(firstIng ? [{ ingredientId: firstIng.id, quantity: 1, wastePct: 3 }] : []);
    setError(null);
    setShowForm(true);
  };

  const previewEcon = calculateBatchEconomics({
    lines: items
      .map((item) => {
        const ing = ingredients.find((i) => i.id === item.ingredientId);
        if (!ing) return null;
        return {
          ingredientId: ing.id,
          ingredientName: ing.name,
          unit: ing.unit,
          currentStockQty: ing.stockQty,
          lowStockThreshold: ing.lowStockThreshold,
          unitCostInr: ing.unitCostInr,
          baseQty: item.quantity,
          wastePct: item.wastePct,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null),
    unitsProduced: Number(yieldUnits) || 1,
    unitsDamaged: 0,
    sellingPricePerUnitInr: Number(sellingPrice) || 0,
  });

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (items.length === 0) {
      setError('Add at least one ingredient to this recipe.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.createRecipe({
        name: name.trim(),
        category: category.trim(),
        yieldUnits: Number(yieldUnits),
        yieldUnitLabel: yieldUnitLabel.trim(),
        defaultSellingPriceInr: Number(sellingPrice),
        defaultWastePct: Number(defaultWastePct),
        items,
      });
      setShowForm(false);
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PLAN_LIMIT_REACHED') {
        setShowForm(false);
        onRequireUpgrade(err.message);
      } else {
        setError(err instanceof ApiError ? err.message : 'Unable to save recipe.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (rec: Recipe) => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteRecipe(rec.id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete recipe.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-[#1B1A17]">
            Recipes &amp; Batch Costing
          </h2>
          <p className="mt-1 text-sm text-[#57534A]">
            Define standard yields, spoilage percentages, and target INR pricing per batch.
          </p>
        </div>

        <button
          type="button"
          onClick={openNewRecipe}
          disabled={ingredients.length === 0}
          className="inline-flex items-center gap-2 rounded-md bg-[#1E5B58] px-4 py-2 text-sm font-semibold text-[#FAF8F4] hover:bg-[#164644] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>New Recipe</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-4 py-3 text-sm text-[#B91C1C]">
          {error}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleSave}
          className="rounded-lg border border-[#1E5B58]/40 bg-[#FAF8F4] p-6 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-[#E5E0D5] pb-3">
            <h3 className="font-display text-lg font-semibold text-[#1B1A17]">
              Define Batch Recipe
            </h3>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              aria-label="Close recipe form"
              className="rounded p-1 text-[#57534A] hover:bg-[#EFECE4] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="lg:col-span-2">
              <label htmlFor="rec-name" className="block text-xs font-medium text-[#1B1A17]">
                Recipe Name
              </label>
              <input
                id="rec-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Mysore Pak Fudge Bars"
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17]"
              />
            </div>

            <div>
              <label htmlFor="rec-yield" className="block text-xs font-medium text-[#1B1A17]">
                Batch Yield
              </label>
              <input
                id="rec-yield"
                type="number"
                min="1"
                required
                value={yieldUnits}
                onChange={(e) => setYieldUnits(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 font-mono text-sm text-[#1B1A17] tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="rec-label" className="block text-xs font-medium text-[#1B1A17]">
                Unit Label
              </label>
              <input
                id="rec-label"
                type="text"
                required
                value={yieldUnitLabel}
                onChange={(e) => setYieldUnitLabel(e.target.value)}
                placeholder="tubs / slices"
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17]"
              />
            </div>

            <div>
              <label htmlFor="rec-price" className="block text-xs font-medium text-[#1B1A17]">
                Selling Price (INR)
              </label>
              <input
                id="rec-price"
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

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#1B1A17]">
                Recipe Ingredients &amp; Spoilage Allowance (%)
              </p>
              <button
                type="button"
                onClick={() => {
                  const first = ingredients[0];
                  if (first) {
                    setItems((prev) => [
                      ...prev,
                      { ingredientId: first.id, quantity: 1, wastePct: Number(defaultWastePct) || 0 },
                    ]);
                  }
                }}
                className="text-xs font-semibold text-[#1E5B58] hover:underline cursor-pointer"
              >
                + Add Line
              </button>
            </div>

            {items.map((item, idx) => {
              const matchedIng = ingredients.find((i) => i.id === item.ingredientId);
              return (
                <div
                  key={idx}
                  className="grid grid-cols-1 gap-3 rounded-md border border-[#E5E0D5] bg-[#F7F4EE] p-3 sm:grid-cols-12 sm:items-end"
                >
                  <div className="sm:col-span-5">
                    <label
                      htmlFor={`rec-ing-${idx}`}
                      className="block text-[11px] font-medium text-[#57534A]"
                    >
                      Ingredient
                    </label>
                    <select
                      id={`rec-ing-${idx}`}
                      value={item.ingredientId}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setItems((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, ingredientId: val } : row))
                        );
                      }}
                      className="mt-1 w-full rounded border border-[#CCC5B6] bg-[#FAF8F4] px-2.5 py-1.5 text-xs text-[#1B1A17]"
                    >
                      {ingredients.map((ing) => (
                        <option key={ing.id} value={ing.id}>
                          {ing.name} ({formatINR(ing.unitCostInr)}/{ing.unit})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-3">
                    <label
                      htmlFor={`rec-qty-${idx}`}
                      className="block text-[11px] font-medium text-[#57534A]"
                    >
                      Quantity ({matchedIng?.unit ?? 'unit'})
                    </label>
                    <input
                      id={`rec-qty-${idx}`}
                      type="number"
                      step="0.001"
                      min="0.001"
                      required
                      value={item.quantity}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setItems((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, quantity: val } : row))
                        );
                      }}
                      className="mt-1 w-full rounded border border-[#CCC5B6] bg-[#FAF8F4] px-2.5 py-1.5 font-mono text-xs text-[#1B1A17] tabular-nums"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label
                      htmlFor={`rec-waste-${idx}`}
                      className="block text-[11px] font-medium text-[#57534A]"
                    >
                      Waste Allowance (%)
                    </label>
                    <input
                      id={`rec-waste-${idx}`}
                      type="number"
                      step="0.5"
                      min="0"
                      max="50"
                      value={item.wastePct}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setItems((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, wastePct: val } : row))
                        );
                      }}
                      className="mt-1 w-full rounded border border-[#CCC5B6] bg-[#FAF8F4] px-2.5 py-1.5 font-mono text-xs text-[#1B1A17] tabular-nums"
                    />
                  </div>

                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      aria-label={`Remove line ${idx + 1}`}
                      onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="rounded p-1.5 text-[#57534A] hover:bg-[#EFECE4] hover:text-[#B91C1C] cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#E5E0D5] pt-4">
            <div className="flex flex-wrap gap-6 text-xs">
              <div>
                <span className="text-[#57534A]">Est. Batch Cost: </span>
                <span className="font-mono font-semibold text-[#1B1A17] tabular-nums">
                  {formatINR(previewEcon.totalCostInr)}
                </span>
              </div>
              <div>
                <span className="text-[#57534A]">Cost / Unit: </span>
                <span className="font-mono font-semibold text-[#1B1A17] tabular-nums">
                  {formatINR(previewEcon.costPerUnitInr)}
                </span>
              </div>
              <div>
                <span className="text-[#57534A]">Target Margin: </span>
                <span className="font-mono font-semibold text-[#22643D] tabular-nums">
                  {previewEcon.grossMarginPct.toFixed(1)}%
                </span>
              </div>
            </div>

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-md border border-[#CCC5B6] px-4 py-2 text-xs font-medium text-[#1B1A17] hover:bg-[#EFECE4] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-[#1E5B58] px-4 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'Saving...' : 'Save Recipe'}
              </button>
            </div>
          </div>
        </form>
      )}

      {recipes.length === 0 ? (
        <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-10 text-center">
          <p className="font-display text-lg font-semibold text-[#1B1A17]">No recipes defined</p>
          <p className="mt-1 text-sm text-[#57534A]">
            Combine ingredients into a standard batch recipe to pre-calculate cost per unit.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {recipes.map((rec) => (
            <div
              key={rec.id}
              className="flex flex-col justify-between rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-5"
            >
              <div>
                <div className="flex items-start justify-between gap-4 border-b border-[#E5E0D5] pb-3">
                  <div>
                    <p className="text-xs text-[#57534A]">
                      {rec.category} · Yield {rec.yieldUnits} {rec.yieldUnitLabel}
                    </p>
                    <h3 className="mt-0.5 font-display text-xl font-semibold text-[#1B1A17]">
                      {rec.name}
                    </h3>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDelete(rec)}
                    aria-label={`Delete recipe '${rec.name}'`}
                    className="rounded p-1.5 text-[#57534A] hover:bg-[#EFECE4] hover:text-[#B91C1C] cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                <ul className="mt-3 space-y-1.5 text-xs">
                  {rec.items.map((item, idx) => (
                    <li
                      key={idx}
                      className="flex items-center justify-between border-b border-[#EFECE4] py-1 last:border-none"
                    >
                      <span className="text-[#1B1A17]">{item.ingredientName}</span>
                      <span className="font-mono text-[#57534A] tabular-nums">
                        {item.quantity} {item.ingredientUnit} (+{item.wastePct}% waste)
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-[#E5E0D5] pt-4">
                <div className="flex gap-5 text-xs">
                  <div>
                    <span className="block text-[#57534A]">Unit Cost</span>
                    <span className="font-mono font-semibold text-[#1B1A17] tabular-nums">
                      {formatINR(rec.estimatedUnitCostInr)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[#57534A]">Sell Price</span>
                    <span className="font-mono font-semibold text-[#1B1A17] tabular-nums">
                      {formatINR(rec.defaultSellingPriceInr)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[#57534A]">Margin</span>
                    <span className="font-mono font-semibold text-[#22643D] tabular-nums">
                      {rec.estimatedMarginPct.toFixed(1)}%
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {onSimulateRecipe && (
                    <button
                      type="button"
                      onClick={() => onSimulateRecipe(rec)}
                      className="rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-xs font-medium text-[#1B1A17] hover:bg-[#EFECE4] whitespace-nowrap cursor-pointer"
                    >
                      Simulate Cost
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onLogBatchFromRecipe(rec)}
                    className="rounded-md bg-[#1E5B58] px-3.5 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] whitespace-nowrap cursor-pointer"
                  >
                    Log Batch
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
