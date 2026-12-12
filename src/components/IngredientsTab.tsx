import { useState, type FormEvent } from 'react';
import { AlertTriangle, PackagePlus, Pencil, Plus, Trash2, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { formatINR } from '../lib/ledgerMath';
import type { Ingredient, IngredientUnit } from '../types/ledger';

interface IngredientsTabProps {
  ingredients: Ingredient[];
  alertEmail?: string;
  emailAlertsEnabled?: boolean;
  onRefresh: () => Promise<void>;
  onRequireUpgrade: (reason: string) => void;
}

const UNITS: IngredientUnit[] = ['kg', 'g', 'L', 'ml', 'pcs'];

export function IngredientsTab({
  ingredients,
  alertEmail,
  emailAlertsEnabled = true,
  onRefresh,
  onRequireUpgrade,
}: IngredientsTabProps) {
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'low'>('all');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [restockTarget, setRestockTarget] = useState<Ingredient | null>(null);

  const [name, setName] = useState('');
  const [unit, setUnit] = useState<IngredientUnit>('kg');
  const [unitCostInr, setUnitCostInr] = useState('60');
  const [stockQty, setStockQty] = useState('10');
  const [lowStockThreshold, setLowStockThreshold] = useState('3');
  const [supplier, setSupplier] = useState('');

  const [restockQty, setRestockQty] = useState('5');
  const [restockCost, setRestockCost] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openNewForm = () => {
    setEditingId(null);
    setName('');
    setUnit('kg');
    setUnitCostInr('');
    setStockQty('');
    setLowStockThreshold('2');
    setSupplier('');
    setError(null);
    setShowForm(true);
  };

  const openEditForm = (ing: Ingredient) => {
    setEditingId(ing.id);
    setName(ing.name);
    setUnit(ing.unit);
    setUnitCostInr(String(ing.unitCostInr));
    setStockQty(String(ing.stockQty));
    setLowStockThreshold(String(ing.lowStockThreshold));
    setSupplier(ing.supplier);
    setError(null);
    setShowForm(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const payload = {
        name: name.trim(),
        unit,
        unitCostInr: Number(unitCostInr),
        stockQty: Number(stockQty),
        lowStockThreshold: Number(lowStockThreshold),
        supplier: supplier.trim(),
      };
      if (editingId) {
        await api.updateIngredient(editingId, payload);
      } else {
        await api.createIngredient(payload);
      }
      setShowForm(false);
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PLAN_LIMIT_REACHED') {
        setShowForm(false);
        onRequireUpgrade(err.message);
      } else {
        setError(err instanceof ApiError ? err.message : 'Could not save ingredient.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRestock = async (e: FormEvent) => {
    e.preventDefault();
    if (!restockTarget) return;
    setError(null);
    setBusy(true);
    try {
      await api.restockIngredient(restockTarget.id, {
        addQty: Number(restockQty),
        newUnitCostInr: restockCost.trim() ? Number(restockCost) : undefined,
      });
      setRestockTarget(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Restock failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (ing: Ingredient) => {
    setError(null);
    setBusy(true);
    try {
      await api.deleteIngredient(ing.id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete ingredient.');
    } finally {
      setBusy(false);
    }
  };

  const lowCount = ingredients.filter(
    (i) => i.lowStockThreshold > 0 && i.stockQty <= i.lowStockThreshold
  ).length;
  const filtered = ingredients.filter((ing) => {
    const matchesSearch =
      ing.name.toLowerCase().includes(search.toLowerCase()) ||
      ing.supplier.toLowerCase().includes(search.toLowerCase());
    const matchesLow =
      filterMode === 'all' ||
      (ing.lowStockThreshold > 0 && ing.stockQty <= ing.lowStockThreshold);
    return matchesSearch && matchesLow;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-[#1B1A17]">
            Ingredients &amp; Pantry Stock
          </h2>
          <p className="mt-1 text-sm text-[#57534A]">
            Track unit costs in INR, current pantry weight or count, and minimum stock alert
            levels.
            {alertEmail && (
              <span className="ml-1 text-xs text-[#1E5B58]">
                {emailAlertsEnabled
                  ? `Breaches notify dashboard & ${alertEmail}.`
                  : 'Breaches notify dashboard (email paused).'}
              </span>
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={openNewForm}
          className="inline-flex items-center gap-2 rounded-md bg-[#1E5B58] px-4 py-2 text-sm font-semibold text-[#FAF8F4] hover:bg-[#164644] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Add Ingredient</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-4 py-3 text-sm text-[#B91C1C]">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-md bg-[#EFECE4] p-1">
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              filterMode === 'all' ? 'bg-[#FAF8F4] text-[#1B1A17]' : 'text-[#57534A]'
            }`}
          >
            All SKUs ({ingredients.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('low')}
            className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              filterMode === 'low' ? 'bg-[#FAF8F4] text-[#1B1A17]' : 'text-[#57534A]'
            }`}
          >
            Low Stock ({lowCount})
          </button>
        </div>

        <div className="w-full sm:w-64">
          <label htmlFor="ingredient-search" className="sr-only">
            Search ingredients or suppliers
          </label>
          <input
            id="ingredient-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter ingredients or supplier..."
            className="w-full rounded-md border border-[#CCC5B6] bg-[#FAF8F4] px-3 py-1.5 text-sm text-[#1B1A17] focus:border-[#1E5B58] focus:outline-none"
          />
        </div>
      </div>

      {showForm && (
        <form
          onSubmit={handleSave}
          className="rounded-lg border border-[#1E5B58]/40 bg-[#FAF8F4] p-5"
        >
          <div className="flex items-center justify-between border-b border-[#E5E0D5] pb-3">
            <h3 className="font-display text-lg font-semibold text-[#1B1A17]">
              {editingId ? 'Edit Ingredient' : 'New Pantry Ingredient'}
            </h3>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              aria-label="Close ingredient form"
              className="rounded p-1 text-[#57534A] hover:bg-[#EFECE4] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label htmlFor="ing-name" className="block text-xs font-medium text-[#1B1A17]">
                Ingredient Name
              </label>
              <input
                id="ing-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Jaggery Powder"
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17]"
              />
            </div>

            <div>
              <label htmlFor="ing-unit" className="block text-xs font-medium text-[#1B1A17]">
                Unit Type
              </label>
              <select
                id="ing-unit"
                value={unit}
                onChange={(e) => setUnit(e.target.value as IngredientUnit)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17]"
              >
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="ing-cost" className="block text-xs font-medium text-[#1B1A17]">
                Unit Cost (INR per {unit})
              </label>
              <input
                id="ing-cost"
                type="number"
                step="0.01"
                min="0"
                required
                value={unitCostInr}
                onChange={(e) => setUnitCostInr(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 font-mono text-sm text-[#1B1A17] tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="ing-stock" className="block text-xs font-medium text-[#1B1A17]">
                Current Stock ({unit})
              </label>
              <input
                id="ing-stock"
                type="number"
                step="0.001"
                min="0"
                required
                value={stockQty}
                onChange={(e) => setStockQty(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 font-mono text-sm text-[#1B1A17] tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="ing-threshold" className="block text-xs font-medium text-[#1B1A17]">
                Minimum Stock Level ({unit})
              </label>
              <input
                id="ing-threshold"
                type="number"
                step="0.001"
                min="0"
                required
                value={lowStockThreshold}
                onChange={(e) => setLowStockThreshold(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 font-mono text-sm text-[#1B1A17] tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="ing-supplier" className="block text-xs font-medium text-[#1B1A17]">
                Supplier
              </label>
              <input
                id="ing-supplier"
                type="text"
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                placeholder="Vendor or Mandi"
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17]"
              />
            </div>
          </div>

          <div className="mt-4 flex justify-end gap-3">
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
              {busy ? 'Saving...' : editingId ? 'Save Changes' : 'Create Ingredient'}
            </button>
          </div>
        </form>
      )}

      {restockTarget && (
        <form
          onSubmit={handleRestock}
          className="rounded-lg border border-[#1E5B58]/40 bg-[#FAF8F4] p-5"
        >
          <div className="flex items-center justify-between border-b border-[#E5E0D5] pb-3">
            <h3 className="font-display text-lg font-semibold text-[#1B1A17]">
              Restock {restockTarget.name}
            </h3>
            <button
              type="button"
              onClick={() => setRestockTarget(null)}
              aria-label="Close restock form"
              className="rounded p-1 text-[#57534A] hover:bg-[#EFECE4] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="restock-qty" className="block text-xs font-medium text-[#1B1A17]">
                Quantity Received ({restockTarget.unit})
              </label>
              <input
                id="restock-qty"
                type="number"
                step="0.001"
                min="0.001"
                required
                value={restockQty}
                onChange={(e) => setRestockQty(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 font-mono text-sm text-[#1B1A17] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="restock-cost" className="block text-xs font-medium text-[#1B1A17]">
                Updated Unit Cost in INR (optional, current {formatINR(restockTarget.unitCostInr)})
              </label>
              <input
                id="restock-cost"
                type="number"
                step="0.01"
                min="0"
                value={restockCost}
                onChange={(e) => setRestockCost(e.target.value)}
                placeholder={String(restockTarget.unitCostInr)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 font-mono text-sm text-[#1B1A17] tabular-nums"
              />
            </div>
          </div>
          <div className="mt-4 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setRestockTarget(null)}
              className="rounded-md border border-[#CCC5B6] px-4 py-2 text-xs font-medium text-[#1B1A17] hover:bg-[#EFECE4] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-[#1E5B58] px-4 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] disabled:opacity-60 cursor-pointer"
            >
              {busy ? 'Updating...' : 'Add to Stock'}
            </button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-10 text-center">
          <p className="font-display text-lg font-semibold text-[#1B1A17]">
            No matching ingredients
          </p>
          <p className="mt-1 text-sm text-[#57534A]">
            Add pantry ingredients with their INR unit rate to build recipes and track stock.
          </p>
          <button
            type="button"
            onClick={openNewForm}
            className="mt-4 rounded-md bg-[#1E5B58] px-4 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] cursor-pointer"
          >
            Add First Ingredient
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-[#DDD7CA] bg-[#FAF8F4]">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#DDD7CA] bg-[#EFECE4]/60 text-xs text-[#57534A]">
                <th className="px-4 py-3 font-medium">Ingredient</th>
                <th className="px-4 py-3 font-medium">Supplier</th>
                <th className="px-4 py-3 text-right font-medium">Unit Cost</th>
                <th className="px-4 py-3 text-right font-medium">On Hand</th>
                <th className="px-4 py-3 text-right font-medium">Min Stock Level</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((ing) => {
                const isLow = ing.lowStockThreshold > 0 && ing.stockQty <= ing.lowStockThreshold;
                return (
                  <tr
                    key={ing.id}
                    className="border-b border-[#EFECE4] last:border-none hover:bg-[#F7F4EE]/60"
                  >
                    <td className="px-4 py-3 font-medium text-[#1B1A17]">{ing.name}</td>
                    <td className="px-4 py-3 text-xs text-[#57534A]">
                      {ing.supplier || '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[#1B1A17] tabular-nums">
                      {formatINR(ing.unitCostInr)} / {ing.unit}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-medium text-[#1B1A17] tabular-nums">
                      {ing.stockQty} {ing.unit}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-[#57534A] tabular-nums">
                      {ing.lowStockThreshold} {ing.unit}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium">
                      {isLow ? (
                        <span className="inline-flex items-center gap-1 text-[#A16207]">
                          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Low stock</span>
                        </span>
                      ) : (
                        <span className="text-[#22643D]">Nominal</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setRestockTarget(ing);
                            setRestockQty('5');
                            setRestockCost('');
                            setError(null);
                          }}
                          aria-label={`Restock '${ing.name}'`}
                          title="Restock"
                          className="rounded p-1.5 text-[#1E5B58] hover:bg-[#EFECE4] cursor-pointer"
                        >
                          <PackagePlus className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditForm(ing)}
                          aria-label={`Edit '${ing.name}'`}
                          title="Edit"
                          className="rounded p-1.5 text-[#57534A] hover:bg-[#EFECE4] hover:text-[#1B1A17] cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(ing)}
                          aria-label={`Delete '${ing.name}'`}
                          title="Delete"
                          className="rounded p-1.5 text-[#57534A] hover:bg-[#EFECE4] hover:text-[#B91C1C] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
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
