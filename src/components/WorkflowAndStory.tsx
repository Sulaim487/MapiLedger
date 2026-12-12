import { useState } from 'react';
import { Scale } from 'lucide-react';

const WORKFLOW_STEPS = [
  {
    num: '01.',
    title: 'Ingredient Pantry & Reorder Thresholds',
    body: 'Record vendor rates per kilogram, litre, or pack in INR alongside minimum par stock levels. Low-stock alerts appear before morning prep begins.',
  },
  {
    num: '02.',
    title: 'Multi-Ingredient Recipes with Spoilage',
    body: 'Model real bakehouse shrinkage—chilled cream loss, sifted flour dust, and packaging breakage—into each recipe so unit costs stay honest.',
  },
  {
    num: '03.',
    title: 'Atomic Batch Deduction & Yield Ledger',
    body: 'Logging a batch deducts all consumed ingredients in one database transaction. If any ingredient runs short, the batch rejects cleanly with zero partial edits.',
  },
  {
    num: '04.',
    title: 'AI Quick-Entry & Daily Sales Reconciliation',
    body: 'Speak or type rough shift notes like "4 kg flour, 1.8 kg sugar, 48 tubs made, 3 cracked" to preview mapped stock deductions before confirming.',
  },
];

export function WorkflowAndStory() {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <>
      <section id="workflow" className="border-b border-[#DDD7CA] bg-[#FAF8F4]">
        <div className="mx-auto max-w-[1280px] px-6 py-16 lg:py-20">
          <div className="max-w-2xl">
            <p className="text-xs font-medium text-[#57534A]">Production Architecture</p>
            <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#1B1A17] [text-wrap:balance]">
              Four deliberate steps from pantry weighing to daily gross margin.
            </h2>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-[#DDD7CA] bg-[#DDD7CA] md:grid-cols-2">
            {WORKFLOW_STEPS.map((step) => (
              <div key={step.num} className="bg-[#FAF8F4] p-7">
                <span className="font-mono text-xs font-medium text-[#1E5B58]">{step.num}</span>
                <h3 className="mt-2 font-display text-xl font-semibold text-[#1B1A17]">
                  {step.title}
                </h3>
                <p className="mt-2.5 text-sm leading-relaxed text-[#57534A]">{step.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="kitchen-story" className="border-b border-[#DDD7CA] bg-[#F7F4EE]">
        <div className="mx-auto grid max-w-[1280px] grid-cols-1 items-stretch gap-10 px-6 py-16 lg:grid-cols-12 lg:py-20">
          <div className="lg:col-span-7">
            <div className="relative h-full min-h-[300px] overflow-hidden rounded-lg border border-[#DDD7CA] bg-[#EFECE4]">
              {!imgFailed ? (
                <img
                  src="/src/assets/images/artisan_bakery_workbench_1796333774107.jpg"
                  alt="Small-batch Indian baker weighing cardamom and flour beside a handwritten ledger notebook"
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full min-h-[300px] flex-col items-center justify-center gap-3 p-8 text-center">
                  <Scale className="h-8 w-8 text-[#1E5B58]" aria-hidden="true" />
                  <p className="font-display text-lg font-semibold text-[#1B1A17]">
                    Small-Batch Kitchen Workbench
                  </p>
                  <p className="max-w-sm text-xs text-[#57534A]">
                    Precision gram-scale costing paired with daily batch yield reconciliation.
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-col justify-between lg:col-span-5">
            <div>
              <p className="text-xs font-medium text-[#57534A]">
                Field Evidence · Kaveri Bakehouse, Indiranagar
              </p>
              <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#1B1A17] [text-wrap:balance]">
                Built around how Indian micro-bakeries actually measure, bake, and sell.
              </h2>
              <p className="mt-4 text-sm leading-relaxed text-[#57534A]">
                “Before MapiLedger, we priced our cardamom tres leches tubs from rough monthly
                dairy bills. Once we logged cracked tubs and pistachio garnish shrinkage per batch,
                we discovered our true unit cost was ₹14.80 higher than assumed—and adjusted counter
                pricing within the first week.”
              </p>
              <p className="mt-4 text-xs font-medium text-[#1B1A17]">
                Ananya Rao · Founder &amp; Head Pastry Baker, Kaveri Bakehouse &amp; Roastery
              </p>
            </div>

            <div className="mt-8 grid grid-cols-2 gap-6 border-t border-[#DDD7CA] pt-6">
              <div>
                <p className="font-mono text-2xl font-semibold text-[#1B1A17] tabular-nums">
                  +6.4%
                </p>
                <p className="mt-1 text-xs text-[#57534A]">
                  Gross margin recovered over 60 days by tracking batch-level spoilage
                </p>
              </div>
              <div>
                <p className="font-mono text-2xl font-semibold text-[#1B1A17] tabular-nums">
                  45 sec
                </p>
                <p className="mt-1 text-xs text-[#57534A]">
                  Average end-of-shift entry via AI quick-entry note parser
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
