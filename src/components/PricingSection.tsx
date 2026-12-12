import { PLAN_CATALOG } from '../lib/plans';
import { formatINR } from '../lib/ledgerMath';
import type { PlanTier } from '../types/ledger';

interface PricingSectionProps {
  currentPlan?: PlanTier;
  onSelectPlan: (tier: PlanTier) => void;
}

export function PricingSection({ currentPlan, onSelectPlan }: PricingSectionProps) {
  const tiers: PlanTier[] = ['starter', 'artisan', 'bakehouse'];

  return (
    <section id="pricing" className="border-b border-[#DDD7CA] bg-[#FAF8F4]">
      <div className="mx-auto max-w-[1280px] px-6 py-16 lg:py-20">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div className="max-w-xl">
            <p className="text-xs font-medium text-[#57534A]">Transparent INR Pricing</p>
            <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#1B1A17] [text-wrap:balance]">
              Start free at the counter, upgrade when production scales.
            </h2>
          </div>
          <p className="text-xs text-[#57534A]">
            Billed in INR via Razorpay Checkout · Instant limit unlock on verified capture
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-6 lg:grid-cols-3">
          {tiers.map((tierId) => {
            const plan = PLAN_CATALOG[tierId];
            const isHighlighted = tierId === 'artisan';
            const isCurrent = currentPlan === tierId;

            return (
              <div
                key={plan.id}
                className={`flex flex-col justify-between rounded-lg border p-7 ${
                  isHighlighted
                    ? 'border-[#1E5B58] bg-[#F7F4EE]'
                    : 'border-[#DDD7CA] bg-[#FAF8F4]'
                }`}
              >
                <div>
                  <p className="text-xs font-medium text-[#57534A]">{plan.audience}</p>
                  <h3 className="mt-1.5 font-display text-2xl font-semibold text-[#1B1A17]">
                    {plan.name}
                  </h3>

                  <div className="mt-5 flex items-baseline gap-1.5 border-b border-[#E5E0D5] pb-5">
                    <span className="font-mono text-3xl font-semibold text-[#1B1A17] tabular-nums">
                      {formatINR(plan.monthlyPriceInr, 0)}
                    </span>
                    <span className="text-xs text-[#57534A]">/ month</span>
                  </div>

                  <dl className="mt-5 space-y-3 text-sm">
                    {plan.limitRows.map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between gap-4 border-b border-[#EFECE4] pb-2.5 last:border-none"
                      >
                        <dt className="text-[#57534A]">{row.label}</dt>
                        <dd className="font-mono text-xs font-medium text-[#1B1A17] tabular-nums">
                          {row.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>

                <div className="mt-7">
                  <button
                    type="button"
                    disabled={isCurrent}
                    onClick={() => onSelectPlan(plan.id)}
                    className={`w-full rounded-md px-4 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:cursor-default disabled:opacity-60 ${
                      isHighlighted
                        ? 'bg-[#1E5B58] text-[#FAF8F4] hover:bg-[#164644]'
                        : 'border border-[#CCC5B6] bg-[#FAF8F4] text-[#1B1A17] hover:bg-[#EFECE4]'
                    }`}
                  >
                    {isCurrent
                      ? 'Current Active Plan'
                      : plan.id === 'starter'
                        ? 'Start Free Ledger'
                        : `Upgrade to ${plan.name}`}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
