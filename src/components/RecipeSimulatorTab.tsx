import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, RotateCcw, Save, SlidersHorizontal, Trash2 } from 'lucide-react';
import {
  auth,
  deleteFirestoreSimulation,
  listFirestoreSimulations,
  saveFirestoreSimulation,
} from '../lib/firebase';
import { calculateBatchEconomics, formatINR, roundQty } from '../lib/ledgerMath';
import {
  storageService,
  type SimulatedIngredientLine,
  type UserSimulationRecord,
} from '../services/storageService';
import type { Ingredient, IngredientUnit, Recipe } from '../types/ledger';

interface RecipeSimulatorTabProps {
  localUserId: string;
  firebaseUid?: string;
  userName: string;
  recipes: Recipe[];
  ingredients: Ingredient[];
  initialRecipe?: Recipe | null;
}

const UNITS: IngredientUnit[] = ['kg', 'g', 'L', 'ml', 'pcs'];

function makeLineId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `line-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const DEFAULT_SIM_LINES: SimulatedIngredientLine[] = [
  { id: 'def-1', name: 'Refined Bakery Flour (Maida)', unit: 'kg', unitCostInr: 58, quantity: 3.6, wastePct: 3 },
  { id: 'def-2', name: 'Fine Castor Sugar', unit: 'kg', unitCostInr: 64, quantity: 1.8, wastePct: 2 },
  { id: 'def-3', name: 'Fresh Dairy Cream (25% Fat)', unit: 'L', unitCostInr: 240, quantity: 4.2, wastePct: 4 },
  { id: 'def-4', name: 'Roasted Pistachio Slivers', unit: 'g', unitCostInr: 1.85, quantity: 240, wastePct: 3 },
  { id: 'def-5', name: 'Food-Grade Kraft Tubs (250ml)', unit: 'pcs', unitCostInr: 14.5, quantity: 48, wastePct: 4 },
];

export function RecipeSimulatorTab({
  localUserId,
  firebaseUid,
  userName,
  recipes,
  ingredients,
  initialRecipe,
}: RecipeSimulatorTabProps) {
  const [title, setTitle] = useState('Cardamom Pistachio Tres Leches Simulation');
  const [category, setCategory] = useState('Cold Desserts');
  const [yieldUnits, setYieldUnits] = useState(48);
  const [damagedUnits, setDamagedUnits] = useState(2);
  const [yieldUnitLabel, setYieldUnitLabel] = useState('tubs');
  const [sellingPrice, setSellingPrice] = useState(220);
  const [scaleWithYield, setScaleWithYield] = useState(true);
  const [lines, setLines] = useState<SimulatedIngredientLine[]>(DEFAULT_SIM_LINES);
  const [activeRecordId, setActiveRecordId] = useState<string | undefined>(undefined);

  const [savedRecords, setSavedRecords] = useState<UserSimulationRecord[]>([]);
  const [loadingSaved, setLoadingSaved] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const useCloudVault = Boolean(firebaseUid && auth.currentUser?.uid === firebaseUid);

  const loadSavedRecords = useCallback(async () => {
    setLoadingSaved(true);
    try {
      const list = useCloudVault && firebaseUid
        ? await listFirestoreSimulations(firebaseUid)
        : await storageService.listUserData(localUserId);
      setSavedRecords(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to read saved simulations.');
    } finally {
      setLoadingSaved(false);
    }
  }, [firebaseUid, localUserId, useCloudVault]);

  useEffect(() => {
    loadSavedRecords();
  }, [loadSavedRecords]);

  const applyRecipeTemplate = useCallback((recipe: Recipe) => {
    setActiveRecordId(undefined);
    setTitle(`${recipe.name} — Cost Simulation`);
    setCategory(recipe.category);
    setYieldUnits(Math.max(1, recipe.yieldUnits));
    setDamagedUnits(0);
    setYieldUnitLabel(recipe.yieldUnitLabel || 'units');
    setSellingPrice(recipe.defaultSellingPriceInr);
    setLines(
      recipe.items.map((item) => ({
        id: makeLineId(),
        name: item.ingredientName ?? 'Ingredient',
        unit: item.ingredientUnit ?? 'kg',
        unitCostInr: item.unitCostInr ?? 0,
        quantity: item.quantity,
        wastePct: item.wastePct,
      }))
    );
    setStatusMsg(null);
    setErrorMsg(null);
  }, []);

  useEffect(() => {
    if (initialRecipe) {
      applyRecipeTemplate(initialRecipe);
    } else if (recipes[0]) {
      applyRecipeTemplate(recipes[0]);
    }
  }, [initialRecipe, recipes, applyRecipeTemplate]);

  const economics = useMemo(() => {
    return calculateBatchEconomics({
      lines: lines.map((line, idx) => ({
        ingredientId: idx + 1,
        ingredientName: line.name,
        unit: line.unit,
        currentStockQty: 999999,
        lowStockThreshold: 0,
        unitCostInr: line.unitCostInr,
        baseQty: line.quantity,
        wastePct: line.wastePct,
      })),
      unitsProduced: Math.max(1, yieldUnits),
      unitsDamaged: Math.max(0, Math.min(Math.max(1, yieldUnits) - 1, damagedUnits)),
      sellingPricePerUnitInr: Math.max(0, sellingPrice),
    });
  }, [lines, yieldUnits, damagedUnits, sellingPrice]);

  const breakEvenUnits =
    sellingPrice > 0 ? Math.ceil(economics.totalCostInr / sellingPrice) : 0;

  const handleYieldChange = (nextYieldRaw: number) => {
    const nextYield = Math.max(1, Math.min(2000, Math.round(nextYieldRaw) || 1));
    if (scaleWithYield && yieldUnits > 0 && nextYield !== yieldUnits) {
      const ratio = nextYield / yieldUnits;
      setLines((prev) =>
        prev.map((l) => ({
          ...l,
          quantity: roundQty(Math.max(0.001, l.quantity * ratio)),
        }))
      );
    }
    setYieldUnits(nextYield);
    if (damagedUnits >= nextYield) {
      setDamagedUnits(Math.max(0, nextYield - 1));
    }
  };

  const handleSaveScenario = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    if (!title.trim()) {
      setErrorMsg('Please provide a scenario name before saving.');
      return;
    }
    if (lines.length === 0) {
      setErrorMsg('Add at least one ingredient to save a simulation.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        id: activeRecordId,
        title: title.trim(),
        category: category.trim() || 'Bakery',
        yieldUnits,
        damagedUnits,
        yieldUnitLabel: yieldUnitLabel.trim() || 'units',
        sellingPricePerUnitInr: sellingPrice,
        items: lines,
        totalCostInr: economics.totalCostInr,
        costPerUnitInr: economics.costPerUnitInr,
        grossMarginPct: economics.grossMarginPct,
      };
      const saved =
        useCloudVault && firebaseUid
          ? await saveFirestoreSimulation(firebaseUid, payload)
          : await storageService.saveUserDataRecord(localUserId, payload);
      setActiveRecordId(saved.id);
      await loadSavedRecords();
      setStatusMsg(`Saved "${saved.title}" to ${userName}'s simulation vault.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save simulation.');
    } finally {
      setSaving(false);
    }
  };

  const handleLoadSaved = (record: UserSimulationRecord) => {
    setActiveRecordId(record.id);
    setTitle(record.title);
    setCategory(record.category);
    setYieldUnits(record.yieldUnits);
    setDamagedUnits(record.damagedUnits);
    setYieldUnitLabel(record.yieldUnitLabel);
    setSellingPrice(record.sellingPricePerUnitInr);
    setLines(record.items);
    setStatusMsg(`Loaded saved simulation "${record.title}".`);
    setErrorMsg(null);
  };

  const handleDeleteSaved = async (recordId: string) => {
    setErrorMsg(null);
    try {
      if (useCloudVault && firebaseUid) {
        await deleteFirestoreSimulation(firebaseUid, recordId);
      } else {
        await storageService.deleteUserDataRecord(localUserId, recordId);
      }
      if (activeRecordId === recordId) {
        setActiveRecordId(undefined);
      }
      await loadSavedRecords();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete simulation.');
    }
  };

  const handleAddLine = () => {
    const pantrySample = ingredients[0];
    setLines((prev) => [
      ...prev,
      pantrySample
        ? {
            id: makeLineId(),
            name: pantrySample.name,
            unit: pantrySample.unit,
            unitCostInr: pantrySample.unitCostInr,
            quantity: 1,
            wastePct: 3,
          }
        : {
            id: makeLineId(),
            name: 'New Ingredient',
            unit: 'kg',
            unitCostInr: 120,
            quantity: 1,
            wastePct: 2,
          },
    ]);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-[#1B1A17]">
            Recipe Cost &amp; Yield Simulator
          </h2>
          <p className="mt-1 text-sm text-[#57534A]">
            Dynamically adjust batch yields, ingredient quantities, and INR pricing to test unit
            costs and gross margins before baking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {recipes.length > 0 && (
            <div className="flex items-center gap-2">
              <label htmlFor="sim-recipe-preset" className="sr-only">
                Load kitchen recipe preset
              </label>
              <select
                id="sim-recipe-preset"
                defaultValue=""
                onChange={(e) => {
                  const found = recipes.find((r) => r.id === Number(e.target.value));
                  if (found) applyRecipeTemplate(found);
                }}
                className="rounded-md border border-[#CCC5B6] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#1B1A17] focus:border-[#1E5B58] focus:outline-none"
              >
                <option value="" disabled>
                  Load Kitchen Recipe...
                </option>
                {recipes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.yieldUnits} {r.yieldUnitLabel})
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              if (recipes[0]) {
                applyRecipeTemplate(recipes[0]);
              } else {
                setActiveRecordId(undefined);
                setTitle('Custom Batch Cost Simulation');
                setYieldUnits(48);
                setDamagedUnits(2);
                setSellingPrice(220);
                setLines(DEFAULT_SIM_LINES);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#CCC5B6] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#1B1A17] hover:bg-[#EFECE4] whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={handleSaveScenario}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#1E5B58] px-4 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] disabled:opacity-60 whitespace-nowrap cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{saving ? 'Saving...' : activeRecordId ? 'Update Scenario' : 'Save Scenario'}</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <p role="status" className="rounded-md border border-[#22643D]/30 bg-[#22643D]/10 px-4 py-2.5 text-xs font-medium text-[#22643D]">
          {statusMsg}
        </p>
      )}
      {errorMsg && (
        <p role="alert" className="rounded-md border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-4 py-2.5 text-xs text-[#B91C1C]">
          {errorMsg}
        </p>
      )}

      {/* Live Calculated Economics Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-4">
          <p className="text-xs text-[#57534A]">Simulated Batch Cost</p>
          <p
            data-testid="sim-total-cost"
            className="mt-1 font-mono text-xl font-semibold text-[#1B1A17] tabular-nums"
          >
            {formatINR(economics.totalCostInr)}
          </p>
        </div>

        <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-4">
          <p className="text-xs text-[#57534A]">
            Unit Cost ({economics.sellableUnits} sellable)
          </p>
          <p
            data-testid="sim-unit-cost"
            className="mt-1 font-mono text-xl font-semibold text-[#1E5B58] tabular-nums"
          >
            {formatINR(economics.costPerUnitInr)}
          </p>
        </div>

        <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-4">
          <p className="text-xs text-[#57534A]">Projected Revenue</p>
          <p
            data-testid="sim-revenue"
            className="mt-1 font-mono text-xl font-semibold text-[#1B1A17] tabular-nums"
          >
            {formatINR(economics.projectedRevenueInr, 0)}
          </p>
        </div>

        <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-4">
          <p className="text-xs text-[#57534A]">Gross Profit</p>
          <p
            data-testid="sim-profit"
            className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
              economics.grossProfitInr >= 0 ? 'text-[#1E5B58]' : 'text-[#B91C1C]'
            }`}
          >
            {formatINR(economics.grossProfitInr, 0)}
          </p>
        </div>

        <div className="col-span-2 rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-4 lg:col-span-1">
          <p className="text-xs text-[#57534A]">Gross Margin</p>
          <p
            data-testid="sim-margin"
            className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
              economics.grossMarginPct >= 50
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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left/Main Simulator Controls */}
        <section
          aria-label="Interactive batch yield and ingredient simulator"
          className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-5 lg:col-span-8 space-y-5"
        >
          <div className="grid grid-cols-1 gap-4 border-b border-[#E5E0D5] pb-5 sm:grid-cols-2">
            <div>
              <label htmlFor="sim-title" className="block text-xs font-medium text-[#1B1A17]">
                Scenario Title
              </label>
              <input
                id="sim-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17] focus:border-[#1E5B58] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="sim-unit-label" className="block text-xs font-medium text-[#1B1A17]">
                  Unit Label
                </label>
                <input
                  id="sim-unit-label"
                  type="text"
                  value={yieldUnitLabel}
                  onChange={(e) => setYieldUnitLabel(e.target.value)}
                  className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17]"
                />
              </div>

              <div>
                <label htmlFor="sim-damaged" className="block text-xs font-medium text-[#1B1A17]">
                  Damaged / Spoiled
                </label>
                <input
                  id="sim-damaged"
                  type="number"
                  min={0}
                  max={Math.max(0, yieldUnits - 1)}
                  value={damagedUnits}
                  onChange={(e) =>
                    setDamagedUnits(Math.max(0, Math.min(yieldUnits - 1, Number(e.target.value) || 0)))
                  }
                  className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 font-mono text-sm text-[#1B1A17] tabular-nums"
                />
              </div>
            </div>
          </div>

          {/* Sliders for Yield and Selling Price */}
          <div className="grid grid-cols-1 gap-5 border-b border-[#E5E0D5] pb-5 sm:grid-cols-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="sim-yield-number" className="font-medium text-[#1B1A17]">
                  Batch Yield ({yieldUnitLabel})
                </label>
                <input
                  id="sim-yield-number"
                  type="number"
                  min={1}
                  max={2000}
                  value={yieldUnits}
                  onChange={(e) => handleYieldChange(Number(e.target.value))}
                  className="w-24 rounded border border-[#CCC5B6] bg-[#F7F4EE] px-2 py-1 text-right font-mono text-xs font-semibold text-[#1B1A17] tabular-nums"
                />
              </div>
              <input
                aria-label="Adjust batch yield slider"
                type="range"
                min={6}
                max={200}
                step={1}
                value={Math.min(200, yieldUnits)}
                onChange={(e) => handleYieldChange(Number(e.target.value))}
                className="w-full accent-[#1E5B58] cursor-pointer"
              />
              <label className="flex items-center gap-2 text-[11px] text-[#57534A] cursor-pointer">
                <input
                  type="checkbox"
                  checked={scaleWithYield}
                  onChange={(e) => setScaleWithYield(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#1E5B58]"
                />
                <span>Scale ingredient quantities proportionally when yield changes</span>
              </label>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="sim-price-number" className="font-medium text-[#1B1A17]">
                  Selling Price per {yieldUnitLabel.replace(/s$/, '') || 'unit'} (INR)
                </label>
                <input
                  id="sim-price-number"
                  type="number"
                  min={0}
                  step={5}
                  value={sellingPrice}
                  onChange={(e) => setSellingPrice(Math.max(0, Number(e.target.value) || 0))}
                  className="w-24 rounded border border-[#CCC5B6] bg-[#F7F4EE] px-2 py-1 text-right font-mono text-xs font-semibold text-[#1B1A17] tabular-nums"
                />
              </div>
              <input
                aria-label="Adjust selling price slider"
                type="range"
                min={20}
                max={1000}
                step={5}
                value={Math.min(1000, sellingPrice)}
                onChange={(e) => setSellingPrice(Number(e.target.value))}
                className="w-full accent-[#1E5B58] cursor-pointer"
              />
              <p className="font-mono text-[11px] text-[#57534A] tabular-nums">
                Break-even volume: {breakEvenUnits} {yieldUnitLabel} at {formatINR(sellingPrice, 0)}
              </p>
            </div>
          </div>

          {/* Ingredient Lines Editor */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-[#1E5B58]" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-[#1B1A17]">
                  Ingredient Quantities &amp; Waste Rates
                </h3>
              </div>
              <button
                type="button"
                onClick={handleAddLine}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E5B58] hover:underline cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Ingredient Line</span>
              </button>
            </div>

            <div className="divide-y divide-[#EFECE4] border-t border-[#E5E0D5]">
              {lines.map((line, idx) => {
                const ded = economics.deductions[idx];
                const sliderMax = line.unit === 'g' || line.unit === 'ml' ? 2000 : line.unit === 'pcs' ? 300 : 25;
                const sliderStep = line.unit === 'g' || line.unit === 'ml' ? 5 : line.unit === 'pcs' ? 1 : 0.05;

                return (
                  <div key={line.id} className="py-3.5 space-y-2">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12 sm:items-end">
                      <div className="sm:col-span-4">
                        <label
                          htmlFor={`sim-name-${line.id}`}
                          className="block text-[11px] text-[#57534A]"
                        >
                          Ingredient
                        </label>
                        <input
                          id={`sim-name-${line.id}`}
                          type="text"
                          value={line.name}
                          onChange={(e) => {
                            const val = e.target.value;
                            setLines((prev) =>
                              prev.map((row) => (row.id === line.id ? { ...row, name: val } : row))
                            );
                          }}
                          className="mt-1 w-full rounded border border-[#CCC5B6] bg-[#F7F4EE] px-2.5 py-1.5 text-xs text-[#1B1A17]"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label
                          htmlFor={`sim-qty-${line.id}`}
                          className="block text-[11px] text-[#57534A]"
                        >
                          Amount ({line.unit})
                        </label>
                        <input
                          id={`sim-qty-${line.id}`}
                          type="number"
                          step="0.001"
                          min="0"
                          value={line.quantity}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setLines((prev) =>
                              prev.map((row) =>
                                row.id === line.id ? { ...row, quantity: val } : row
                              )
                            );
                          }}
                          className="mt-1 w-full rounded border border-[#CCC5B6] bg-[#F7F4EE] px-2 py-1.5 font-mono text-xs text-[#1B1A17] tabular-nums"
                        />
                      </div>

                      <div className="sm:col-span-1">
                        <label
                          htmlFor={`sim-unit-${line.id}`}
                          className="block text-[11px] text-[#57534A]"
                        >
                          Unit
                        </label>
                        <select
                          id={`sim-unit-${line.id}`}
                          value={line.unit}
                          onChange={(e) => {
                            const val = e.target.value as IngredientUnit;
                            setLines((prev) =>
                              prev.map((row) => (row.id === line.id ? { ...row, unit: val } : row))
                            );
                          }}
                          className="mt-1 w-full rounded border border-[#CCC5B6] bg-[#F7F4EE] px-1.5 py-1.5 text-xs text-[#1B1A17]"
                        >
                          {UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-2">
                        <label
                          htmlFor={`sim-cost-${line.id}`}
                          className="block text-[11px] text-[#57534A]"
                        >
                          Rate (₹/{line.unit})
                        </label>
                        <input
                          id={`sim-cost-${line.id}`}
                          type="number"
                          step="0.05"
                          min="0"
                          value={line.unitCostInr}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setLines((prev) =>
                              prev.map((row) =>
                                row.id === line.id ? { ...row, unitCostInr: val } : row
                              )
                            );
                          }}
                          className="mt-1 w-full rounded border border-[#CCC5B6] bg-[#F7F4EE] px-2 py-1.5 font-mono text-xs text-[#1B1A17] tabular-nums"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label
                          htmlFor={`sim-waste-${line.id}`}
                          className="block text-[11px] text-[#57534A]"
                        >
                          Waste %
                        </label>
                        <input
                          id={`sim-waste-${line.id}`}
                          type="number"
                          step="0.5"
                          min="0"
                          max="50"
                          value={line.wastePct}
                          onChange={(e) => {
                            const val = Math.max(0, Math.min(50, Number(e.target.value) || 0));
                            setLines((prev) =>
                              prev.map((row) =>
                                row.id === line.id ? { ...row, wastePct: val } : row
                              )
                            );
                          }}
                          className="mt-1 w-full rounded border border-[#CCC5B6] bg-[#F7F4EE] px-2 py-1.5 font-mono text-xs text-[#1B1A17] tabular-nums"
                        />
                      </div>

                      <div className="flex items-center justify-between sm:col-span-1 sm:justify-end">
                        <button
                          type="button"
                          aria-label={`Remove ${line.name}`}
                          onClick={() =>
                            setLines((prev) => prev.filter((row) => row.id !== line.id))
                          }
                          className="rounded p-1.5 text-[#57534A] hover:bg-[#EFECE4] hover:text-[#B91C1C] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <input
                        aria-label={`Adjust quantity for ${line.name}`}
                        type="range"
                        min={0}
                        max={Math.max(sliderMax, line.quantity * 1.5)}
                        step={sliderStep}
                        value={line.quantity}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setLines((prev) =>
                            prev.map((row) =>
                              row.id === line.id ? { ...row, quantity: val } : row
                            )
                          );
                        }}
                        className="h-1.5 flex-1 min-w-[160px] accent-[#1E5B58] cursor-pointer"
                      />
                      <span className="font-mono text-[11px] text-[#57534A] tabular-nums">
                        Eff. qty {ded?.totalDeductedQty ?? line.quantity} {line.unit} · Line cost{' '}
                        <strong className="text-[#1B1A17]">
                          {formatINR(ded?.lineCostInr ?? 0)}
                        </strong>
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Right: User-Isolated Saved Scenarios in IndexedDB */}
        <aside
          aria-label="Saved personal recipe simulations"
          className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-5 lg:col-span-4 space-y-4"
        >
          <div className="border-b border-[#E5E0D5] pb-3">
            <h3 className="font-display text-lg font-semibold text-[#1B1A17]">
              Personal Simulation Vault
            </h3>
            <p className="mt-0.5 text-xs text-[#57534A]">
              Saved privately for <strong>{userName}</strong> (isolated per account).
            </p>
          </div>

          {loadingSaved ? (
            <p className="py-6 text-xs text-[#57534A]">Loading saved simulations...</p>
          ) : savedRecords.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-sm font-medium text-[#1B1A17]">No saved scenarios yet</p>
              <p className="mt-1 text-xs text-[#57534A]">
                Adjust sliders and click &ldquo;Save Scenario&rdquo; to store personal cost models
                for your account.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[#EFECE4]">
              {savedRecords.map((rec) => {
                const isSelected = activeRecordId === rec.id;
                return (
                  <li key={rec.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleLoadSaved(rec)}
                        className="text-left cursor-pointer group"
                      >
                        <p
                          className={`text-xs font-semibold group-hover:text-[#1E5B58] ${
                            isSelected ? 'text-[#1E5B58]' : 'text-[#1B1A17]'
                          }`}
                        >
                          {rec.title}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-[#57534A] tabular-nums">
                          {rec.yieldUnits} {rec.yieldUnitLabel} · {formatINR(rec.costPerUnitInr)}
                          /unit · {rec.grossMarginPct.toFixed(1)}% margin
                        </p>
                      </button>

                      <button
                        type="button"
                        aria-label={`Delete simulation '${rec.title}'`}
                        onClick={() => handleDeleteSaved(rec.id)}
                        className="rounded p-1 text-[#57534A] hover:bg-[#EFECE4] hover:text-[#B91C1C] shrink-0 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
