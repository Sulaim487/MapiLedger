import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { AiParseResult, Ingredient, Recipe } from '../src/types/ledger';

export async function parseKitchenNoteWithGemini(params: {
  note: string;
  ingredients: Ingredient[];
  recipes: Recipe[];
}): Promise<AiParseResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured in Settings > Secrets. Add your key to enable AI quick-entry parsing.'
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const ingredientCatalog = params.ingredients.map((i) => ({
    id: i.id,
    name: i.name,
    unit: i.unit,
  }));

  const recipeCatalog = params.recipes.map((r) => ({
    id: r.id,
    name: r.name,
    yieldUnits: r.yieldUnits,
    yieldUnitLabel: r.yieldUnitLabel,
    defaultSellingPriceInr: r.defaultSellingPriceInr,
  }));

  const prompt = `
Parse the following small-batch Indian bakery/kitchen production note into structured batch and ingredient consumption fields.
Map mentioned ingredients to the closest matching ingredient ID from the catalog whenever possible. If an ingredient is not in the catalog, set ingredientId to null and confidence to "unmatched".
Convert units to match the matched catalog ingredient unit when reasonable (e.g. 500 g -> 0.5 kg if catalog unit is kg, or keep kg/g/L/ml/pcs).

EXISTING INGREDIENTS CATALOG:
${JSON.stringify(ingredientCatalog)}

EXISTING RECIPES CATALOG:
${JSON.stringify(recipeCatalog)}

KITCHEN NOTE TO PARSE:
"""
${params.note}
"""
`.trim();

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction:
        'You are a meticulous bakery and cafe production accountant. Extract exact ingredient quantities, batch yield, damaged/cracked units, and selling price in INR strictly from the provided note and catalog. Never fabricate ingredients not implied by the note.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          recipeId: { type: Type.INTEGER, nullable: true },
          recipeName: { type: Type.STRING },
          productName: { type: Type.STRING },
          unitsProduced: { type: Type.INTEGER },
          unitsDamaged: { type: Type.INTEGER },
          unitLabel: { type: Type.STRING },
          sellingPricePerUnitInr: { type: Type.NUMBER, nullable: true },
          notes: { type: Type.STRING },
          ingredients: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                ingredientId: { type: Type.INTEGER, nullable: true },
                matchedName: { type: Type.STRING },
                rawText: { type: Type.STRING },
                quantity: { type: Type.NUMBER },
                unit: { type: Type.STRING },
                wastePct: { type: Type.NUMBER },
                confidence: { type: Type.STRING },
              },
              required: ['matchedName', 'rawText', 'quantity', 'unit', 'wastePct', 'confidence'],
            },
          },
          unmatchedNotes: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: [
          'recipeName',
          'productName',
          'unitsProduced',
          'unitsDamaged',
          'unitLabel',
          'notes',
          'ingredients',
          'unmatchedNotes',
        ],
      },
    },
  });

  const rawText = response.text?.trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty response while parsing the batch note.');
  }

  const parsed = JSON.parse(rawText) as AiParseResult;
  const validIngredientIds = new Set(params.ingredients.map((i) => i.id));
  const validUnits = new Set(['kg', 'g', 'L', 'ml', 'pcs']);

  return {
    recipeId:
      parsed.recipeId && params.recipes.some((r) => r.id === parsed.recipeId)
        ? parsed.recipeId
        : null,
    recipeName: String(parsed.recipeName || ''),
    productName: String(parsed.productName || 'Custom Kitchen Batch'),
    unitsProduced: Math.max(1, Math.floor(Number(parsed.unitsProduced) || 1)),
    unitsDamaged: Math.max(0, Math.floor(Number(parsed.unitsDamaged) || 0)),
    unitLabel: String(parsed.unitLabel || 'units'),
    sellingPricePerUnitInr:
      parsed.sellingPricePerUnitInr !== null && Number.isFinite(Number(parsed.sellingPricePerUnitInr))
        ? Math.max(0, Number(parsed.sellingPricePerUnitInr))
        : null,
    notes: String(parsed.notes || params.note.slice(0, 200)),
    ingredients: Array.isArray(parsed.ingredients)
      ? parsed.ingredients.map((line) => {
          const validId =
            line.ingredientId !== null && validIngredientIds.has(Number(line.ingredientId))
              ? Number(line.ingredientId)
              : null;
          const catalogMatch = validId
            ? params.ingredients.find((i) => i.id === validId)
            : undefined;
          return {
            ingredientId: validId,
            matchedName: catalogMatch ? catalogMatch.name : String(line.matchedName || 'Unknown'),
            rawText: String(line.rawText || ''),
            quantity: Math.max(0, Number(line.quantity) || 0),
            unit: catalogMatch
              ? catalogMatch.unit
              : validUnits.has(line.unit)
                ? line.unit
                : 'kg',
            wastePct: Math.max(0, Math.min(50, Number(line.wastePct) || 0)),
            confidence:
              validId === null
                ? 'unmatched'
                : line.confidence === 'medium'
                  ? 'medium'
                  : 'high',
          };
        })
      : [],
    unmatchedNotes: Array.isArray(parsed.unmatchedNotes)
      ? parsed.unmatchedNotes.map((s) => String(s))
      : [],
  };
}
