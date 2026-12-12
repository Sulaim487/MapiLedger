import { formatINR } from '../lib/ledgerMath';
import { getPlanDefinition, PLAN_CATALOG } from '../lib/plans';
import type { BillingOrder, PlanTier, UserProfile } from '../types/ledger';

interface BillingTabProps {
  user: UserProfile;
  orders: BillingOrder[];
  onOpenUpgrade: (tier: Exclude<PlanTier, 'starter'>) => void;
}

export function BillingTab({ user, orders, onOpenUpgrade }: BillingTabProps) {
  const current = getPlanDefinition(user.planTier);

  const usageRows = [
    {
      label: 'Active Pantry Ingredients',
      used: user.usage.ingredients,
      limit: current.limits.maxIngredients,
    },
    {
      label: 'Saved Recipes',
      used: user.usage.recipes,
      limit: current.limits.maxRecipes,
    },
    {
      label: 'Batches Logged This Month',
      used: user.usage.batchesThisMonth,
      limit: current.limits.maxBatchesPerMonth,
    },
    {
      label: 'AI Quick-Entry Parses This Month',
      used: user.usage.aiParsesThisMonth,
      limit: current.limits.maxAiParsesPerMonth,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-[#1B1A17]">
            Plan Limits &amp; INR Billing
          </h2>
          <p className="mt-1 text-sm text-[#57534A]">
            Paid quotas unlock strictly after verified Razorpay payment capture.
          </p>
        </div>

        {user.planTier !== 'bakehouse' && (
          <button
            type="button"
            onClick={() => onOpenUpgrade(user.planTier === 'starter' ? 'artisan' : 'bakehouse')}
            className="rounded-md bg-[#1E5B58] px-4 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] cursor-pointer"
          >
            Upgrade Plan
          </button>
        )}
      </div>

      <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-[#E5E0D5] pb-4">
          <div>
            <p className="text-xs text-[#57534A]">Active Subscription</p>
            <h3 className="mt-0.5 font-display text-xl font-semibold text-[#1B1A17]">
              {current.name}
            </h3>
          </div>
          <p className="font-mono text-lg font-semibold text-[#1B1A17] tabular-nums">
            {formatINR(current.monthlyPriceInr, 0)} / month
          </p>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2">
          {usageRows.map((row) => {
            const pct = Math.min(100, Math.round((row.used / Math.max(1, row.limit)) * 100));
            return (
              <div key={row.label} className="border-b border-[#EFECE4] pb-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#1B1A17]">{row.label}</span>
                  <span className="font-mono text-[#57534A] tabular-nums">
                    {row.used} / {row.limit >= 1000 ? 'Unlimited' : row.limit}
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#EFECE4]">
                  <div
                    className="h-full bg-[#1E5B58]"
                    style={{ width: `${row.limit >= 1000 ? 12 : pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {(['artisan', 'bakehouse'] as const).map((tierId) => {
          const p = PLAN_CATALOG[tierId];
          const isActive = user.planTier === tierId;
          return (
            <div
              key={tierId}
              className="flex items-center justify-between gap-4 rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-5"
            >
              <div>
                <p className="font-display text-lg font-semibold text-[#1B1A17]">{p.name}</p>
                <p className="mt-0.5 text-xs text-[#57534A]">{p.audience}</p>
                <p className="mt-2 font-mono text-sm font-semibold text-[#1E5B58] tabular-nums">
                  {formatINR(p.monthlyPriceInr, 0)} / month
                </p>
              </div>
              <button
                type="button"
                disabled={isActive}
                onClick={() => onOpenUpgrade(tierId)}
                className="rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-4 py-2 text-xs font-semibold text-[#1B1A17] hover:bg-[#EFECE4] disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                {isActive ? 'Active' : 'Select Plan'}
              </button>
            </div>
          );
        })}
      </div>

      <div className="rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-5">
        <h3 className="font-display text-lg font-semibold text-[#1B1A17]">Payment &amp; Order Log</h3>
        {orders.length === 0 ? (
          <p className="mt-3 text-sm text-[#57534A]">No upgrade orders created yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E5E0D5] text-[#57534A]">
                  <th className="py-2 font-medium">Order ID</th>
                  <th className="py-2 font-medium">Plan</th>
                  <th className="py-2 text-right font-medium">Amount</th>
                  <th className="py-2 font-medium pl-4">Status</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((ord) => (
                  <tr key={ord.id} className="border-b border-[#EFECE4] last:border-none">
                    <td className="py-2.5 font-mono text-[#1B1A17]">{ord.id}</td>
                    <td className="py-2.5 text-[#1B1A17]">{PLAN_CATALOG[ord.planTier].name}</td>
                    <td className="py-2.5 text-right font-mono text-[#1B1A17] tabular-nums">
                      {formatINR(ord.amountPaise / 100)}
                    </td>
                    <td className="py-2.5 pl-4 font-medium capitalize text-[#1E5B58]">
                      {ord.status} ({ord.mode})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
