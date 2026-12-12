import { useEffect, useState } from 'react';
import { CheckCircle2, ShieldCheck, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { formatINR } from '../lib/ledgerMath';
import { PLAN_CATALOG } from '../lib/plans';
import type { BillingOrder, PlanTier, UserProfile } from '../types/ledger';

interface UpgradeModalProps {
  open: boolean;
  targetPlan: Exclude<PlanTier, 'starter'>;
  user: UserProfile;
  reason?: string | null;
  onClose: () => void;
  onUpgraded: (user: UserProfile) => Promise<void>;
}

interface RazorpayInstance {
  open: () => void;
  on: (
    event: 'payment.failed',
    callback: (response: { error?: { description?: string; reason?: string } }) => void
  ) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

export function UpgradeModal({
  open,
  targetPlan,
  user,
  reason,
  onClose,
  onUpgraded,
}: UpgradeModalProps) {
  const [selectedTier, setSelectedTier] = useState<Exclude<PlanTier, 'starter'>>(targetPlan);
  const [order, setOrder] = useState<BillingOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedTier(targetPlan);
    setOrder(null);
    setError(null);
    setSuccessMsg(null);
  }, [open, targetPlan]);

  if (!open) return null;

  const plan = PLAN_CATALOG[selectedTier];

  const handleStartCheckout = async () => {
    setBusy(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await api.createOrder(selectedTier);
      const createdOrder = res.order;

      const publicKey = createdOrder.razorpayKeyId || import.meta.env.VITE_RAZORPAY_KEY_ID;
      if (createdOrder.mode === 'live' && publicKey) {
        if (!window.Razorpay) {
          await new Promise<void>((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'https://checkout.razorpay.com/v1/checkout.js';
            script.onload = () => resolve();
            script.onerror = () => reject(new Error('Failed to load Razorpay Checkout.'));
            document.body.appendChild(script);
          });
        }

        const rzp = new window.Razorpay!({
          key: publicKey,
          amount: createdOrder.amountPaise,
          currency: createdOrder.currency || 'INR',
          name: 'MapiLedger',
          description: `${plan.name} Monthly Subscription`,
          order_id: createdOrder.id,
          prefill: { name: user.name, email: user.email },
          modal: {
            ondismiss: () => {
              setBusy(false);
              setOrder(null);
              setError('Payment cancelled before completion. Your plan remains unchanged.');
            },
          },
          handler: async (response: {
            razorpay_order_id: string;
            razorpay_payment_id: string;
            razorpay_signature: string;
          }) => {
            try {
              const verified = await api.verifyPayment(response);
              setSuccessMsg(`${plan.name} limits unlocked after verified Razorpay capture.`);
              await onUpgraded(verified.user);
            } catch (e) {
              setOrder(null);
              setError(e instanceof ApiError ? e.message : 'Payment signature check failed.');
            } finally {
              setBusy(false);
            }
          },
        });

        rzp.on('payment.failed', (failureResp) => {
          setBusy(false);
          setOrder(null);
          setError(
            failureResp?.error?.description ||
              'Payment failed in Razorpay Checkout. Please try again.'
          );
        });

        setOrder(createdOrder);
        rzp.open();
        return;
      }
      setOrder(createdOrder);
      setBusy(false);
    } catch (err) {
      setOrder(null);
      setError(err instanceof ApiError ? err.message : 'Unable to create Razorpay order.');
      setBusy(false);
    }
  };

  const handleSandboxAuthorize = async (outcome: 'captured' | 'failed') => {
    if (!order) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.completeSandboxOrder(order.id, outcome);
      if (outcome === 'captured') {
        setSuccessMsg(`${plan.name} limits unlocked via signed HMAC-SHA256 webhook verification.`);
        await onUpgraded(res.user);
      } else {
        setError('Payment marked failed — plan limits remain unchanged.');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to settle checkout.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B1A17]/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upgrade-modal-title"
    >
      <div className="w-full max-w-lg rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-6 shadow-lg">
        <div className="flex items-start justify-between border-b border-[#E5E0D5] pb-4">
          <div>
            <p className="text-xs font-medium text-[#57534A]">INR Billing · Razorpay Checkout</p>
            <h2 id="upgrade-modal-title" className="mt-1 font-display text-2xl font-semibold text-[#1B1A17]">
              Upgrade Kitchen Plan
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upgrade modal"
            className="rounded p-1.5 text-[#57534A] hover:bg-[#EFECE4] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {reason && (
          <p className="mt-4 rounded border border-[#A16207]/30 bg-[#A16207]/10 px-3 py-2 text-xs text-[#A16207]">
            {reason}
          </p>
        )}

        <div className="mt-4 grid grid-cols-2 gap-3">
          {(['artisan', 'bakehouse'] as const).map((tier) => {
            const p = PLAN_CATALOG[tier];
            const active = selectedTier === tier;
            return (
              <button
                key={tier}
                type="button"
                onClick={() => {
                  setSelectedTier(tier);
                  setOrder(null);
                  setError(null);
                }}
                className={`rounded-md border p-3.5 text-left transition-colors cursor-pointer ${
                  active
                    ? 'border-[#1E5B58] bg-[#E6F0EF]/50'
                    : 'border-[#DDD7CA] bg-[#F7F4EE] hover:bg-[#EFECE4]'
                }`}
              >
                <p className="font-display text-base font-semibold text-[#1B1A17]">{p.name}</p>
                <p className="mt-1 font-mono text-sm font-semibold text-[#1E5B58] tabular-nums">
                  {formatINR(p.monthlyPriceInr, 0)} / mo
                </p>
              </button>
            );
          })}
        </div>

        <dl className="mt-4 space-y-2 rounded-md border border-[#E5E0D5] bg-[#F7F4EE] p-4 text-xs">
          {plan.limitRows.map((row) => (
            <div key={row.label} className="flex justify-between">
              <dt className="text-[#57534A]">{row.label}</dt>
              <dd className="font-mono font-medium text-[#1B1A17] tabular-nums">{row.value}</dd>
            </div>
          ))}
        </dl>

        {order && order.mode === 'sandbox' && !successMsg && (
          <div className="mt-4 space-y-3 rounded-md border border-[#1E5B58]/40 bg-[#F7F4EE] p-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#1B1A17]">
                Razorpay Order Created (Preview Mode)
              </span>
              <span className="font-mono text-[#57534A]">{order.id}</span>
            </div>
            <p className="text-xs text-[#57534A]">
              Complete checkout to dispatch a signed HMAC-SHA256 webhook event and unlock{' '}
              <strong>{plan.name}</strong> ({formatINR(plan.monthlyPriceInr, 0)}).
            </p>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSandboxAuthorize('captured')}
                className="flex-1 rounded-md bg-[#1E5B58] px-4 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'Verifying...' : `Pay ${formatINR(plan.monthlyPriceInr, 0)} (Simulate Capture)`}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSandboxAuthorize('failed')}
                className="rounded-md border border-[#CCC5B6] px-3 py-2 text-xs font-medium text-[#57534A] hover:bg-[#EFECE4] cursor-pointer"
              >
                Simulate Failure
              </button>
            </div>
          </div>
        )}

        {successMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-md border border-[#22643D]/30 bg-[#22643D]/10 px-3 py-2.5 text-xs text-[#22643D]">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {error && (
          <p role="alert" className="mt-4 rounded border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-3 py-2 text-xs text-[#B91C1C]">
            {error}
          </p>
        )}

        <div className="mt-5 flex items-center justify-between border-t border-[#E5E0D5] pt-4">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-[#57534A]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#1E5B58]" />
            <span>HMAC-SHA256 raw webhook &amp; idempotent settlement</span>
          </span>

          {!order && !successMsg && (
            <button
              type="button"
              disabled={busy || user.planTier === selectedTier}
              onClick={handleStartCheckout}
              className="rounded-md bg-[#1E5B58] px-5 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] disabled:opacity-55 cursor-pointer"
            >
              {busy
                ? 'Creating Order...'
                : user.planTier === selectedTier
                  ? 'Already Active'
                  : `Continue to Razorpay (${formatINR(plan.monthlyPriceInr, 0)})`}
            </button>
          )}

          {successMsg && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-[#1E5B58] px-5 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] cursor-pointer"
            >
              Done
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
