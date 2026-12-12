import { useMemo, useRef, useState } from 'react';
import { CheckCircle2, Mic, MicOff, Sparkles, Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { calculateBatchEconomics, formatINR } from '../lib/ledgerMath';
import type { AiParseResult, Ingredient, Recipe } from '../types/ledger';

interface AiQuickEntryTabProps {
  ingredients: Ingredient[];
  recipes: Recipe[];
  onCommitted: (warnings: string[]) => Promise<void>;
  onRequireUpgrade: (reason: string) => void;
}

const SAMPLE_NOTES = [
  '4 kg flour, 1.8 kg sugar, 1.1 kg butter, 4.2 L cream, 48 tubs made of Cardamom Pistachio Tres Leches, 3 cracked, selling at ₹220',
  '2.4 kg cream cheese, 2.8 L cream, 1.6 L espresso decoction, 36 tubs Filter Kaapi Tiramisu made, 1 damaged',
];

interface DraftLine {
  ingredientId: number | null;
  matchedName: string;
  rawText: string;
  quantity: number;
  wastePct: number;
  confidence: 'high' | 'medium' | 'unmatched';
}

export function AiQuickEntryTab({
  ingredients,
  recipes,
  onCommitted,
  onRequireUpgrade,
}: AiQuickEntryTabProps) {
  const [note, setNote] = useState(SAMPLE_NOTES[0]);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<AiParseResult | null>(null);

  // Editable confirmation state
  const [productName, setProductName] = useState('');
  const [recipeId, setRecipeId] = useState<number | null>(null);
  const [unitsProduced, setUnitsProduced] = useState(1);
  const [unitsDamaged, setUnitsDamaged] = useState(0);
  const [unitLabel, setUnitLabel] = useState('tubs');
  const [sellingPrice, setSellingPrice] = useState(220);
  const [lines, setLines] = useState<DraftLine[]>([]);

  const recognitionRef = useRef<unknown>(null);

  const speechSupported =
    typeof window !== 'undefined' &&
    ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);

  const toggleVoice = () => {
    if (listening && recognitionRef.current) {
      (recognitionRef.current as { stop: () => void }).stop();
      setListening(false);
      return;
    }

    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) return;

    const rec = new SpeechRec() as {
      lang: string;
      interimResults: boolean;
      onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onerror: () => void;
      onend: () => void;
      start: () => void;
    };
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (event) => {
      const transcript = Array.from(event.results)
        .map((r) => r[0]?.transcript ?? '')
        .join(' ')
        .trim();
      if (transcript) {
        setNote((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const handleParse = async () => {
    setError(null);
    setParsing(true);
    try {
      const res = await api.parseNote(note);
      const p = res.parsed;
      setParsed(p);
      setProductName(p.productName);
      setRecipeId(p.recipeId);
      setUnitsProduced(p.unitsProduced);
      setUnitsDamaged(p.unitsDamaged);
      setUnitLabel(p.unitLabel || 'units');

      const matchedRecipe = p.recipeId
        ? recipes.find((r) => r.id === p.recipeId)
        : recipes.find((r) => r.name.toLowerCase() === p.productName.toLowerCase());

      setSellingPrice(
        p.sellingPricePerUnitInr ?? matchedRecipe?.defaultSellingPriceInr ?? 220
      );

      setLines(
        p.ingredients.map((item) => ({
          ingredientId: item.ingredientId,
          matchedName: item.matchedName,
          rawText: item.rawText,
          quantity: item.quantity,
          wastePct: item.wastePct,
          confidence: item.confidence,
        }))
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PLAN_LIMIT_REACHED') {
        onRequireUpgrade(err.message);
      } else {
        setError(err instanceof ApiError ? err.message : 'Unable to parse batch note.');
      }
    } finally {
      setParsing(false);
    }
  };

  const confirmedLines = useMemo(
    () => lines.filter((l): l is DraftLine & { ingredientId: number } => l.ingredientId !== null && l.quantity > 0),
    [lines]
  );

  const previewEcon = useMemo(() => {
    const econLines = confirmedLines
      .map((l) => {
        const ing = ingredients.find((i) => i.id === l.ingredientId);
        if (!ing) return null;
        return {
          ingredientId: ing.id,
          ingredientName: ing.name,
          unit: ing.unit,
          currentStockQty: ing.stockQty,
          lowStockThreshold: ing.lowStockThreshold,
          unitCostInr: ing.unitCostInr,
          baseQty: l.quantity,
          wastePct: l.wastePct,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return calculateBatchEconomics({
      lines: econLines,
      unitsProduced,
      unitsDamaged,
      sellingPricePerUnitInr: sellingPrice,
    });
  }, [confirmedLines, ingredients, unitsProduced, unitsDamaged, sellingPrice]);

  const handleConfirmCommit = async () => {
    if (confirmedLines.length === 0) {
      setError('Map at least one matched ingredient before committing this batch.');
      return;
    }
    setCommitting(true);
    setError(null);
    try {
      const res = await api.createBatch({
        recipeId,
        productName: productName.trim(),
        unitsProduced,
        unitsDamaged,
        unitLabel: unitLabel.trim(),
        sellingPricePerUnitInr: sellingPrice,
        notes: `AI Quick-Entry: ${note.slice(0, 240)}`,
        ingredients: confirmedLines.map((l) => ({
          ingredientId: l.ingredientId,
          quantity: l.quantity,
          wastePct: l.wastePct,
        })),
      });
      setParsed(null);
      setLines([]);
      await onCommitted(res.lowStockWarnings);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PLAN_LIMIT_REACHED') {
        onRequireUpgrade(err.message);
      } else {
        setError(err instanceof ApiError ? err.message : 'Could not commit parsed batch.');
      }
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-semibold text-[#1B1A17]">
          AI Quick-Entry Shift Parser
        </h2>
        <p className="mt-1 text-sm text-[#57534A]">
          Paste or dictate rough shift notes. Gemini extracts structured quantities on the server
          and holds changes for your explicit confirmation before deducting stock.
        </p>
      </div>

      <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="ai-note-input" className="text-xs font-semibold text-[#1B1A17]">
            Kitchen / Production Note
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {SAMPLE_NOTES.map((sample, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setNote(sample)}
                className="rounded border border-[#CCC5B6] bg-[#F7F4EE] px-2.5 py-1 text-[11px] font-medium text-[#57534A] hover:text-[#1B1A17] cursor-pointer"
              >
                Sample Note {i + 1}
              </button>
            ))}
          </div>
        </div>

        <textarea
          id="ai-note-input"
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder='e.g. "4 kg flour, 1.8 kg sugar, 48 tubs made, 3 cracked"'
          className="w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] p-3 text-sm text-[#1B1A17] focus:border-[#1E5B58] focus:outline-none"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {speechSupported && (
              <button
                type="button"
                onClick={toggleVoice}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-medium cursor-pointer ${
                  listening
                    ? 'border-[#B91C1C] bg-[#B91C1C]/10 text-[#B91C1C]'
                    : 'border-[#CCC5B6] bg-[#F7F4EE] text-[#1B1A17] hover:bg-[#EFECE4]'
                }`}
              >
                {listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                <span>{listening ? 'Stop Dictation' : 'Dictate Note'}</span>
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={parsing || note.trim().length < 3}
            onClick={handleParse}
            className="inline-flex items-center gap-2 rounded-md bg-[#1E5B58] px-5 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] disabled:opacity-55 cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{parsing ? 'Parsing Note...' : 'Parse to Structured Draft'}</span>
          </button>
        </div>

        {error && (
          <p role="alert" className="rounded border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-3 py-2.5 text-xs text-[#B91C1C]">
            {error}
          </p>
        )}
      </div>

      {parsed && (
        <div className="rounded-lg border border-[#1E5B58]/50 bg-[#FAF8F4] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E0D5] pb-3">
            <div>
              <p className="text-xs font-medium text-[#1E5B58]">
                Review Draft · Stock is NOT deducted until you confirm
              </p>
              <h3 className="font-display text-xl font-semibold text-[#1B1A17]">
                Confirm Parsed Batch Entry
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setParsed(null)}
              className="rounded border border-[#CCC5B6] px-3 py-1 text-xs text-[#57534A] hover:bg-[#EFECE4] cursor-pointer"
            >
              Discard Draft
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="lg:col-span-2">
              <label htmlFor="ai-prod" className="block text-xs font-medium text-[#1B1A17]">
                Product Name
              </label>
              <input
                id="ai-prod"
                type="text"
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17]"
              />
            </div>
            <div>
              <label htmlFor="ai-made" className="block text-xs font-medium text-[#1B1A17]">
                Units Made
              </label>
              <input
                id="ai-made"
                type="number"
                min="1"
                value={unitsProduced}
                onChange={(e) => setUnitsProduced(Number(e.target.value))}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 font-mono text-sm text-[#1B1A17] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="ai-cracked" className="block text-xs font-medium text-[#1B1A17]">
                Cracked / Waste
              </label>
              <input
                id="ai-cracked"
                type="number"
                min="0"
                value={unitsDamaged}
                onChange={(e) => setUnitsDamaged(Number(e.target.value))}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 font-mono text-sm text-[#1B1A17] tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="ai-price" className="block text-xs font-medium text-[#1B1A17]">
                Sell Price (INR)
              </label>
              <input
                id="ai-price"
                type="number"
                step="0.5"
                min="0"
                value={sellingPrice}
                onChange={(e) => setSellingPrice(Number(e.target.value))}
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 font-mono text-sm text-[#1B1A17] tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <p className="text-xs font-medium text-[#1B1A17]">Mapped Ingredients</p>
            {lines.map((line, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 gap-3 rounded-md border border-[#E5E0D5] bg-[#F7F4EE] p-3 sm:grid-cols-12 sm:items-end"
              >
                <div className="sm:col-span-5">
                  <label
                    htmlFor={`ai-ing-${idx}`}
                    className="block text-[11px] text-[#57534A]"
                  >
                    Note: “{line.rawText}” ({line.confidence})
                  </label>
                  <select
                    id={`ai-ing-${idx}`}
                    value={line.ingredientId ?? ''}
                    onChange={(e) => {
                      const val = e.target.value ? Number(e.target.value) : null;
                      setLines((prev) =>
                        prev.map((row, i) =>
                          i === idx
                            ? {
                                ...row,
                                ingredientId: val,
                                confidence: val ? 'high' : 'unmatched',
                              }
                            : row
                        )
                      );
                    }}
                    className="mt-1 w-full rounded border border-[#CCC5B6] bg-[#FAF8F4] px-2.5 py-1.5 text-xs text-[#1B1A17]"
                  >
                    <option value="">-- Select Pantry Ingredient --</option>
                    {ingredients.map((ing) => (
                      <option key={ing.id} value={ing.id}>
                        {ing.name} ({ing.stockQty} {ing.unit} on hand)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label
                    htmlFor={`ai-qty-${idx}`}
                    className="block text-[11px] text-[#57534A]"
                  >
                    Quantity
                  </label>
                  <input
                    id={`ai-qty-${idx}`}
                    type="number"
                    step="0.001"
                    min="0"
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
                    htmlFor={`ai-waste-${idx}`}
                    className="block text-[11px] text-[#57534A]"
                  >
                    Waste (%)
                  </label>
                  <input
                    id={`ai-waste-${idx}`}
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
                    aria-label={`Remove parsed line ${idx + 1}`}
                    onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                    className="rounded p-1.5 text-[#57534A] hover:bg-[#EFECE4] hover:text-[#B91C1C] cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {parsed.unmatchedNotes.length > 0 && (
            <p className="text-xs text-[#A16207]">
              Unmatched notes: {parsed.unmatchedNotes.join(' · ')}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#E5E0D5] pt-4">
            <div className="flex flex-wrap gap-6 text-xs">
              <div>
                <span className="text-[#57534A]">Computed Cost: </span>
                <span className="font-mono font-semibold text-[#1B1A17] tabular-nums">
                  {formatINR(previewEcon.totalCostInr)}
                </span>
              </div>
              <div>
                <span className="text-[#57534A]">Unit Cost: </span>
                <span className="font-mono font-semibold text-[#1B1A17] tabular-nums">
                  {formatINR(previewEcon.costPerUnitInr)}
                </span>
              </div>
              <div>
                <span className="text-[#57534A]">Gross Margin: </span>
                <span className="font-mono font-semibold text-[#22643D] tabular-nums">
                  {previewEcon.grossMarginPct.toFixed(1)}%
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={committing || previewEcon.hasInsufficientStock || confirmedLines.length === 0}
              onClick={handleConfirmCommit}
              className="inline-flex items-center gap-2 rounded-md bg-[#1E5B58] px-5 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] disabled:opacity-55 cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>{committing ? 'Committing...' : 'Confirm & Commit Batch'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
