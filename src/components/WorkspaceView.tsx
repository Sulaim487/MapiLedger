import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ChefHat,
  CreditCard,
  FileSpreadsheet,
  LogOut,
  Package,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { api } from '../lib/api';
import { PLAN_CATALOG } from '../lib/plans';
import type {
  BatchRecord,
  BillingOrder,
  Ingredient,
  PlanTier,
  Recipe,
  SaleRecord,
  StockAlert,
  UserProfile,
} from '../types/ledger';
import { AiQuickEntryTab } from './AiQuickEntryTab';
import { BatchLedgerTab } from './BatchLedgerTab';
import { BatchModal } from './BatchModal';
import { BillingTab } from './BillingTab';
import { IngredientsTab } from './IngredientsTab';
import { RecipesTab } from './RecipesTab';
import { RecipeSimulatorTab } from './RecipeSimulatorTab';
import { ReportsTab } from './ReportsTab';
import { SaleModal } from './SaleModal';
import { SalesExportTab } from './SalesExportTab';
import { UpgradeModal } from './UpgradeModal';

export type WorkspaceSection =
  | 'ledger'
  | 'ingredients'
  | 'recipes'
  | 'simulator'
  | 'ai-entry'
  | 'sales'
  | 'reports'
  | 'billing';

interface WorkspaceViewProps {
  user: UserProfile;
  initialUpgradePlan?: Exclude<PlanTier, 'starter'> | null;
  onUserUpdated: (user: UserProfile) => void;
  onBackToLanding: () => void;
  onSignOut: () => Promise<void>;
}

const NAV_ITEMS: Array<{ id: WorkspaceSection; label: string; icon: typeof BookOpen }> = [
  { id: 'ledger', label: 'Batch Ledger', icon: BookOpen },
  { id: 'ingredients', label: 'Ingredients', icon: Package },
  { id: 'recipes', label: 'Recipes', icon: ChefHat },
  { id: 'simulator', label: 'Cost Simulator', icon: SlidersHorizontal },
  { id: 'ai-entry', label: 'AI Quick-Entry', icon: Sparkles },
  { id: 'sales', label: 'Sales & Export', icon: FileSpreadsheet },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'billing', label: 'Plan & Billing', icon: CreditCard },
];

export function WorkspaceView({
  user,
  initialUpgradePlan,
  onUserUpdated,
  onBackToLanding,
  onSignOut,
}: WorkspaceViewProps) {
  const [section, setSection] = useState<WorkspaceSection>(
    user.isLocalOnly ? 'simulator' : 'ledger'
  );
  const [simulatorRecipe, setSimulatorRecipe] = useState<Recipe | null>(null);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [batches, setBatches] = useState<BatchRecord[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [orders, setOrders] = useState<BillingOrder[]>([]);
  const [alerts, setAlerts] = useState<StockAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchModalRecipe, setBatchModalRecipe] = useState<Recipe | null>(null);
  const [saleModalBatch, setSaleModalBatch] = useState<BatchRecord | null>(null);
  const [lowStockBanner, setLowStockBanner] = useState<string[]>([]);

  const [upgradeOpen, setUpgradeOpen] = useState(Boolean(initialUpgradePlan));
  const [upgradeTier, setUpgradeTier] = useState<Exclude<PlanTier, 'starter'>>(
    initialUpgradePlan ?? 'artisan'
  );
  const [upgradeReason, setUpgradeReason] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    if (user.isLocalOnly) {
      setLoading(false);
      return;
    }
    setLoadError(null);
    try {
      const [meRes, ingRes, recRes, batchRes, saleRes, ordRes, alertRes] = await Promise.all([
        api.me(),
        api.getIngredients(),
        api.getRecipes(),
        api.getBatches(),
        api.getSales(),
        api.getOrders(),
        api.getAlerts(),
      ]);
      onUserUpdated({
        ...meRes.user,
        localUserId: user.localUserId,
        firebaseUid: user.firebaseUid,
      });
      setIngredients(ingRes.ingredients);
      setRecipes(recRes.recipes);
      setBatches(batchRes.batches);
      setSales(saleRes.sales);
      setOrders(ordRes.orders);
      setAlerts(alertRes.alerts);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load workspace data.');
    } finally {
      setLoading(false);
    }
  }, [onUserUpdated, user.firebaseUid, user.isLocalOnly, user.localUserId]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const handleAcknowledgeAlert = async (id: number) => {
    await api.acknowledgeAlert(id);
    setAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, acknowledged: true } : a)));
  };

  const handleAcknowledgeAllAlerts = async () => {
    await api.acknowledgeAllAlerts();
    setAlerts((prev) => prev.map((a) => ({ ...a, acknowledged: true })));
    setLowStockBanner([]);
  };

  const handleUpdateAlertSettings = async (payload: {
    alertEmail: string;
    emailAlertsEnabled: boolean;
  }) => {
    const res = await api.updateAlertSettings(payload);
    onUserUpdated({
      ...res.user,
      localUserId: user.localUserId,
      firebaseUid: user.firebaseUid,
    });
  };

  const handleRequireUpgrade = (reason: string) => {
    setUpgradeReason(reason);
    setUpgradeTier(user.planTier === 'starter' ? 'artisan' : 'bakehouse');
    setUpgradeOpen(true);
  };

  const unacknowledgedAlertCount = alerts.filter((a) => !a.acknowledged).length;
  const activeNav = NAV_ITEMS.find((n) => n.id === section) ?? NAV_ITEMS[0];

  return (
    <div className="min-h-screen bg-[#F7F4EE] text-[#1B1A17] lg:flex">
      {/* Desktop Sidebar */}
      <aside className="no-print border-b border-[#DDD7CA] bg-[#FAF8F4] lg:flex lg:w-[248px] lg:shrink-0 lg:flex-col lg:justify-between lg:border-b-0 lg:border-r">
        <div>
          <div className="flex items-center justify-between border-b border-[#E5E0D5] px-5 py-4">
            <button
              type="button"
              onClick={onBackToLanding}
              className="font-display text-xl font-semibold tracking-tight text-[#1B1A17] hover:text-[#1E5B58] cursor-pointer"
            >
              MapiLedger
            </button>
          </div>

          <div className="border-b border-[#E5E0D5] px-5 py-3.5">
            <p className="truncate text-xs font-semibold text-[#1B1A17]">{user.kitchenName}</p>
            <p className="truncate text-[11px] text-[#57534A]">
              {PLAN_CATALOG[user.planTier].name} · {user.name}
            </p>
          </div>

          <nav aria-label="Workspace sections" className="flex gap-1 overflow-x-auto p-3 lg:flex-col">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#1E5B58] text-[#FAF8F4]'
                      : 'text-[#57534A] hover:bg-[#EFECE4] hover:text-[#1B1A17]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {item.id === 'ledger' && unacknowledgedAlertCount > 0
                      ? `${item.label} (${unacknowledgedAlertCount})`
                      : item.label}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="hidden border-t border-[#E5E0D5] p-4 lg:block">
          <button
            type="button"
            onClick={onSignOut}
            className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs font-medium text-[#57534A] hover:bg-[#EFECE4] hover:text-[#1B1A17] cursor-pointer"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Log Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0">
        <header className="no-print flex items-center justify-between gap-4 border-b border-[#DDD7CA] bg-[#FAF8F4] px-5 py-3.5 sm:px-6">
          <div className="flex min-w-0 items-center text-xs text-[#57534A]">
            <span className="truncate max-w-[140px] sm:max-w-none">{user.kitchenName}</span>
            <span className="mx-2 shrink-0">/</span>
            <span className="font-semibold text-[#1B1A17] whitespace-nowrap shrink-0">
              {activeNav.label}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {section !== 'ledger' && !user.isLocalOnly && (
              <button
                type="button"
                onClick={() => {
                  setBatchModalRecipe(null);
                  setBatchModalOpen(true);
                }}
                className="rounded-md bg-[#1E5B58] px-3.5 py-1.5 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Log Batch
              </button>
            )}
            <button
              type="button"
              onClick={onSignOut}
              className="rounded-md border border-[#CCC5B6] px-3 py-1.5 text-xs font-medium text-[#57534A] hover:text-[#1B1A17] whitespace-nowrap shrink-0 lg:hidden cursor-pointer"
            >
              Log Out
            </button>
          </div>
        </header>

        <main className="mx-auto max-w-[1160px] p-6">
          {loading ? (
            <div className="space-y-4">
              <div className="h-24 animate-pulse rounded-lg bg-[#EFECE4]" />
              <div className="h-64 animate-pulse rounded-lg bg-[#EFECE4]" />
            </div>
          ) : loadError ? (
            <div role="alert" className="rounded-lg border border-[#B91C1C]/30 bg-[#B91C1C]/10 p-6 text-sm text-[#B91C1C]">
              {loadError}
            </div>
          ) : (
            <>
              {section === 'ledger' && (
                <BatchLedgerTab
                  batches={batches}
                  ingredients={ingredients}
                  alerts={alerts}
                  user={user}
                  lowStockBanner={lowStockBanner}
                  onOpenNewBatch={() => {
                    setBatchModalRecipe(null);
                    setBatchModalOpen(true);
                  }}
                  onRecordSale={(b) => setSaleModalBatch(b)}
                  onAcknowledgeAlert={handleAcknowledgeAlert}
                  onAcknowledgeAllAlerts={handleAcknowledgeAllAlerts}
                  onUpdateAlertSettings={handleUpdateAlertSettings}
                />
              )}

              {section === 'ingredients' && (
                <IngredientsTab
                  ingredients={ingredients}
                  alertEmail={user.alertEmail}
                  emailAlertsEnabled={user.emailAlertsEnabled}
                  onRefresh={refreshAll}
                  onRequireUpgrade={handleRequireUpgrade}
                />
              )}

              {section === 'recipes' && (
                <RecipesTab
                  recipes={recipes}
                  ingredients={ingredients}
                  onRefresh={refreshAll}
                  onLogBatchFromRecipe={(rec) => {
                    setBatchModalRecipe(rec);
                    setBatchModalOpen(true);
                  }}
                  onSimulateRecipe={(rec) => {
                    setSimulatorRecipe(rec);
                    setSection('simulator');
                  }}
                  onRequireUpgrade={handleRequireUpgrade}
                />
              )}

              {section === 'simulator' && (
                <RecipeSimulatorTab
                  localUserId={user.localUserId || `server:${user.id}`}
                  firebaseUid={user.firebaseUid}
                  userName={user.name}
                  recipes={recipes}
                  ingredients={ingredients}
                  initialRecipe={simulatorRecipe}
                />
              )}

              {section === 'ai-entry' && (
                <AiQuickEntryTab
                  ingredients={ingredients}
                  recipes={recipes}
                  onCommitted={async (warnings) => {
                    setLowStockBanner(warnings);
                    await refreshAll();
                    setSection('ledger');
                  }}
                  onRequireUpgrade={handleRequireUpgrade}
                />
              )}

              {section === 'sales' && (
                <SalesExportTab
                  sales={sales}
                  batches={batches}
                  kitchenName={user.kitchenName}
                />
              )}

              {section === 'reports' && (
                <ReportsTab recipes={recipes} batches={batches} sales={sales} />
              )}

              {section === 'billing' && (
                <BillingTab
                  user={user}
                  orders={orders}
                  onOpenUpgrade={(tier) => {
                    setUpgradeReason(null);
                    setUpgradeTier(tier);
                    setUpgradeOpen(true);
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>

      <BatchModal
        open={batchModalOpen}
        initialRecipe={batchModalRecipe}
        ingredients={ingredients}
        recipes={recipes}
        onClose={() => setBatchModalOpen(false)}
        onCommitted={async (warnings) => {
          setBatchModalOpen(false);
          setLowStockBanner(warnings);
          await refreshAll();
          setSection('ledger');
        }}
        onRequireUpgrade={handleRequireUpgrade}
      />

      <SaleModal
        batch={saleModalBatch}
        onClose={() => setSaleModalBatch(null)}
        onSaved={refreshAll}
      />

      <UpgradeModal
        open={upgradeOpen}
        targetPlan={upgradeTier}
        user={user}
        reason={upgradeReason}
        onClose={() => setUpgradeOpen(false)}
        onUpgraded={async (updatedUser) => {
          onUserUpdated({
            ...updatedUser,
            localUserId: user.localUserId,
            firebaseUid: user.firebaseUid,
          });
          await refreshAll();
        }}
      />
    </div>
  );
}
