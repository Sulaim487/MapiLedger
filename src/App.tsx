import { useCallback, useEffect, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { AuthModal } from './components/AuthModal';
import { EditorialHero } from './components/EditorialHero';
import { FirebaseErrorBoundary } from './components/FirebaseErrorBoundary';
import { PricingSection } from './components/PricingSection';
import { TopBar } from './components/TopBar';
import { WorkflowAndStory } from './components/WorkflowAndStory';
import { WorkspaceView } from './components/WorkspaceView';
import { api } from './lib/api';
import { auth, logOut } from './lib/firebase';
import { DEMO_ACCOUNT_PASSWORD, storageService } from './services/storageService';
import type { PlanTier, UserProfile } from './types/ledger';

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [view, setView] = useState<'landing' | 'workspace'>('landing');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [pendingUpgradePlan, setPendingUpgradePlan] = useState<Exclude<PlanTier, 'starter'> | null>(
    null
  );
  const [checkingSession, setCheckingSession] = useState(true);

  const handleOpenDemo = useCallback(async () => {
    try {
      const res = await api.enterDemo();
      const synced = await storageService.syncServerAuthenticatedUser({
        email: res.user.email,
        fullName: res.user.name,
        kitchenName: res.user.kitchenName,
        passwordForNewRecord: DEMO_ACCOUNT_PASSWORD,
      });
      setUser({ ...res.user, localUserId: synced.user.id });
      setView('workspace');
    } catch {
      setAuthModalOpen(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const autostart = params.get('autostart') === '1';

    (async () => {
      try {
        await auth.authStateReady();
        const [res, localSession] = await Promise.all([
          api.session(),
          storageService.getActiveSession(),
        ]);
        if (!active) return;

        if (res.authenticated && res.user) {
          const synced = await storageService.syncServerAuthenticatedUser({
            email: res.user.email,
            fullName: res.user.name,
            kitchenName: res.user.kitchenName,
          });
          if (!active) return;
          setUser({ ...res.user, localUserId: synced.user.id });
          if (autostart) {
            setView('workspace');
          }
        } else if (auth.currentUser) {
          const syncRes = await api.firebaseSync();
          if (!active) return;
          setUser({
            ...syncRes.user,
            firebaseUid: auth.currentUser.uid,
            localUserId: auth.currentUser.uid,
          });
          if (autostart) {
            setView('workspace');
          }
        } else if (localSession) {
          setUser({
            id: 0,
            email: localSession.user.email,
            name: localSession.user.fullName,
            kitchenName: localSession.user.kitchenName,
            planTier: 'starter',
            planStatus: 'active',
            isDemo: false,
            alertEmail: localSession.user.email,
            emailAlertsEnabled: false,
            localUserId: localSession.user.id,
            isLocalOnly: true,
            usage: {
              ingredients: 0,
              recipes: 0,
              batchesThisMonth: 0,
              aiParsesThisMonth: 0,
            },
          });
          if (autostart) {
            setView('workspace');
          }
        } else if (autostart) {
          const demoRes = await api.enterDemo();
          const synced = await storageService.syncServerAuthenticatedUser({
            email: demoRes.user.email,
            fullName: demoRes.user.name,
            kitchenName: demoRes.user.kitchenName,
            passwordForNewRecord: DEMO_ACCOUNT_PASSWORD,
          });
          if (!active) return;
          setUser({ ...demoRes.user, localUserId: synced.user.id });
          setView('workspace');
        }
      } catch {
        // Ignore network errors during initial check
      } finally {
        if (active) setCheckingSession(false);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const handleOpenWorkspace = () => {
    if (user) {
      setView('workspace');
    } else {
      setAuthModalOpen(true);
    }
  };

  const handleSelectPlan = (tier: PlanTier) => {
    if (tier === 'starter') {
      handleOpenWorkspace();
      return;
    }
    setPendingUpgradePlan(tier);
    if (user) {
      setView('workspace');
    } else {
      setAuthModalOpen(true);
    }
  };

  const handleSignOut = async () => {
    await Promise.all([api.logout(), logOut().catch(() => {})]);
    storageService.logout();
    setUser(null);
    setPendingUpgradePlan(null);
    setView('landing');
  };

  return (
    <FirebaseErrorBoundary>
      <MotionConfig reducedMotion="user">
      {view === 'workspace' && user ? (
        <WorkspaceView
          user={user}
          initialUpgradePlan={pendingUpgradePlan}
          onUserUpdated={setUser}
          onBackToLanding={() => {
            setPendingUpgradePlan(null);
            setView('landing');
          }}
          onSignOut={handleSignOut}
        />
      ) : (
        <div className="min-h-screen bg-[#F7F4EE] text-[#1B1A17]">
          <TopBar
            onOpenWorkspace={handleOpenWorkspace}
            isAuthenticated={Boolean(user)}
          />

          <main>
            <EditorialHero
              onOpenWorkspace={handleOpenWorkspace}
              onTryDemo={handleOpenDemo}
            />
            <WorkflowAndStory />
            <PricingSection
              currentPlan={user?.planTier}
              onSelectPlan={handleSelectPlan}
            />
          </main>

          <footer className="bg-[#F7F4EE] px-6 py-10">
            <div className="mx-auto flex max-w-[1280px] flex-col items-start justify-between gap-4 border-t border-[#DDD7CA] pt-8 sm:flex-row sm:items-center">
              <div>
                <p className="font-display text-base font-semibold text-[#1B1A17]">MapiLedger</p>
                <p className="mt-0.5 text-xs text-[#57534A]">
                  Small-batch ingredient stock, yield costing, and INR margin ledger.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-6 text-xs text-[#57534A]">
                <a href="#ledger-preview" className="hover:text-[#1B1A17]">
                  Margin Preview
                </a>
                <a href="#workflow" className="hover:text-[#1B1A17]">
                  Workflow
                </a>
                <a href="#pricing" className="hover:text-[#1B1A17]">
                  Pricing
                </a>
                {!checkingSession && (
                  <button
                    type="button"
                    onClick={handleOpenWorkspace}
                    className="font-medium text-[#1E5B58] hover:underline cursor-pointer"
                  >
                    {user ? 'Open Workspace' : 'Sign In'}
                  </button>
                )}
              </div>
            </div>
          </footer>

          <AuthModal
            open={authModalOpen}
            onClose={() => setAuthModalOpen(false)}
            onAuthenticated={(authedUser) => {
              setUser(authedUser);
              setAuthModalOpen(false);
              setView('workspace');
            }}
          />
        </div>
      )}
      </MotionConfig>
    </FirebaseErrorBoundary>
  );
}
