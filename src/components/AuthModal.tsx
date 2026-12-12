import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { api, ApiError, setAuthToken } from '../lib/api';
import {
  ensureFirestoreUserProfile,
  logOut,
  signInWithGoogle,
} from '../lib/firebase';
import {
  DEMO_ACCOUNT_EMAIL,
  DEMO_ACCOUNT_PASSWORD,
  storageService,
} from '../services/storageService';
import type { UserProfile } from '../types/ledger';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (user: UserProfile) => void;
}

export function AuthModal({ open, onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [name, setName] = useState('');
  const [kitchenName, setKitchenName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const switchMode = (nextMode: 'login' | 'register') => {
    setMode(nextMode);
    setError(null);
  };

  const handleFillDemoAccount = () => {
    setMode('login');
    setEmail(DEMO_ACCOUNT_EMAIL);
    setPassword(DEMO_ACCOUNT_PASSWORD);
    setError(null);
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      setAuthToken(null);
      const cred = await signInWithGoogle();
      await ensureFirestoreUserProfile(cred.user, kitchenName.trim() || undefined);
      const res = await api.firebaseSync(kitchenName.trim() || undefined);
      storageService.logout();
      onAuthenticated({
        ...res.user,
        firebaseUid: cred.user.uid,
        localUserId: cred.user.uid,
      });
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('Google sign-in popup was closed before completing.');
      } else {
        setError(err instanceof Error ? err.message : 'Unable to sign in with Google.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    if (mode === 'register') {
      if (name.trim().length < 2) {
        setError('Please enter your full name.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setLoading(true);
    try {
      await logOut().catch(() => {});
      if (mode === 'register') {
        const localSignup = await storageService.signUp({
          fullName: name.trim(),
          kitchenName: kitchenName.trim() || `${name.trim()}'s Kitchen`,
          email: normalizedEmail,
          password,
          confirmPassword,
        });

        try {
          const res = await api.register({
            email: normalizedEmail,
            password,
            name: name.trim(),
            kitchenName: kitchenName.trim() || `${name.trim()}'s Kitchen`,
          });
          onAuthenticated({ ...res.user, localUserId: localSignup.user.id });
          return;
        } catch (serverErr) {
          if (serverErr instanceof ApiError && serverErr.status === 409) {
            onAuthenticated({
              id: 0,
              email: localSignup.user.email,
              name: localSignup.user.fullName,
              kitchenName: localSignup.user.kitchenName,
              planTier: 'starter',
              planStatus: 'active',
              isDemo: false,
              alertEmail: localSignup.user.email,
              emailAlertsEnabled: false,
              localUserId: localSignup.user.id,
              isLocalOnly: true,
              usage: {
                ingredients: 0,
                recipes: 0,
                batchesThisMonth: 0,
                aiParsesThisMonth: 0,
              },
            });
            return;
          }
          if (serverErr instanceof ApiError) {
            throw serverErr;
          }
          // Network/offline fallback uses self-contained IndexedDB account
          onAuthenticated({
            id: 0,
            email: localSignup.user.email,
            name: localSignup.user.fullName,
            kitchenName: localSignup.user.kitchenName,
            planTier: 'starter',
            planStatus: 'active',
            isDemo: false,
            alertEmail: localSignup.user.email,
            emailAlertsEnabled: false,
            localUserId: localSignup.user.id,
            isLocalOnly: true,
            usage: {
              ingredients: 0,
              recipes: 0,
              batchesThisMonth: 0,
              aiParsesThisMonth: 0,
            },
          });
          return;
        }
      }

      // Login flow: verify against IndexedDB Web Crypto store + backend API
      let localUser = null as { id: string; fullName: string; kitchenName: string; email: string } | null;
      let localErr: unknown = null;
      try {
        const localRes = await storageService.login({ email: normalizedEmail, password });
        localUser = localRes.user;
      } catch (err) {
        localErr = err;
      }

      try {
        const serverRes = await api.login(normalizedEmail, password);
        const synced =
          localUser ??
          (
            await storageService.syncServerAuthenticatedUser({
              email: serverRes.user.email,
              fullName: serverRes.user.name,
              kitchenName: serverRes.user.kitchenName,
              passwordForNewRecord: password,
            })
          ).user;
        onAuthenticated({ ...serverRes.user, localUserId: synced.id });
        return;
      } catch (serverErr) {
        if (localUser) {
          // User authenticated cleanly in local IndexedDB store
          onAuthenticated({
            id: 0,
            email: localUser.email,
            name: localUser.fullName,
            kitchenName: localUser.kitchenName,
            planTier: 'starter',
            planStatus: 'active',
            isDemo: false,
            alertEmail: localUser.email,
            emailAlertsEnabled: false,
            localUserId: localUser.id,
            isLocalOnly: true,
            usage: {
              ingredients: 0,
              recipes: 0,
              batchesThisMonth: 0,
              aiParsesThisMonth: 0,
            },
          });
          return;
        }
        if (serverErr instanceof ApiError) {
          throw serverErr;
        }
        throw localErr instanceof Error
          ? localErr
          : new Error('Invalid email or password.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid email or password.');
    } finally {
      setLoading(false);
    }
  };

  const handleDemo = async () => {
    setError(null);
    setLoading(true);
    try {
      await logOut().catch(() => {});
      const res = await api.enterDemo();
      const synced = await storageService.syncServerAuthenticatedUser({
        email: res.user.email,
        fullName: res.user.name,
        kitchenName: res.user.kitchenName,
        passwordForNewRecord: DEMO_ACCOUNT_PASSWORD,
      });
      onAuthenticated({ ...res.user, localUserId: synced.user.id });
    } catch {
      try {
        const localDemo = await storageService.login({
          email: DEMO_ACCOUNT_EMAIL,
          password: DEMO_ACCOUNT_PASSWORD,
        });
        onAuthenticated({
          id: 0,
          email: localDemo.user.email,
          name: localDemo.user.fullName,
          kitchenName: localDemo.user.kitchenName,
          planTier: 'starter',
          planStatus: 'active',
          isDemo: true,
          alertEmail: localDemo.user.email,
          emailAlertsEnabled: false,
          localUserId: localDemo.user.id,
          isLocalOnly: true,
          usage: {
            ingredients: 0,
            recipes: 0,
            batchesThisMonth: 0,
            aiParsesThisMonth: 0,
          },
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to open demo kitchen.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B1A17]/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-6 shadow-lg">
        <div className="flex items-start justify-between gap-4 border-b border-[#E5E0D5] pb-4">
          <div>
            <p className="text-xs font-medium text-[#57534A]">MapiLedger Workspace Access</p>
            <h2 id="auth-modal-title" className="mt-1 font-display text-2xl font-semibold text-[#1B1A17]">
              {mode === 'login' ? 'Sign in to your ledger' : 'Create your kitchen ledger'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="rounded p-1.5 text-[#57534A] hover:bg-[#EFECE4] hover:text-[#1B1A17] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4">
          <button
            type="button"
            disabled={loading}
            onClick={handleGoogleSignIn}
            className="flex w-full items-center justify-center gap-2.5 rounded-md border border-[#CCC5B6] bg-[#FAF8F4] px-4 py-2.5 text-sm font-medium text-[#1B1A17] hover:bg-[#EFECE4] disabled:opacity-60 cursor-pointer"
          >
            <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.3 0 6.08-1.09 8.11-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.23 1.16-3.25 0-6-2.19-6.98-5.15H1.01v3.14C3.05 21.18 7.21 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.02 14c-.25-.73-.39-1.52-.39-2.34 0-.81.14-1.6.39-2.34V6.18H1.01C.37 7.46 0 8.9 0 10.45c0 1.55.37 2.99 1.01 4.27L5.02 14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.05 2.82 1.01 6.91l4.01 3.14c.98-2.96 3.73-5.3 6.98-5.3Z"
              />
            </svg>
            <span>Continue with Google</span>
          </button>

          <div className="my-4 flex items-center gap-3 text-[11px] uppercase tracking-[0.14em] text-[#7A7467]">
            <span className="h-px flex-1 bg-[#E5E0D5]" />
            <span>or email ledger</span>
            <span className="h-px flex-1 bg-[#E5E0D5]" />
          </div>
        </div>

        <div className="flex rounded-md bg-[#EFECE4] p-1">
          <button
            type="button"
            onClick={() => switchMode('login')}
            className={`flex-1 rounded py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              mode === 'login' ? 'bg-[#FAF8F4] text-[#1B1A17]' : 'text-[#57534A]'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => switchMode('register')}
            className={`flex-1 rounded py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              mode === 'register' ? 'bg-[#FAF8F4] text-[#1B1A17]' : 'text-[#57534A]'
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-3.5">
          {mode === 'register' && (
            <>
              <div>
                <label htmlFor="auth-name" className="block text-xs font-medium text-[#1B1A17]">
                  Full Name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Rohan Kulkarni"
                  className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17] focus:border-[#1E5B58] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="auth-kitchen" className="block text-xs font-medium text-[#1B1A17]">
                  Bakery or Cafe Name
                </label>
                <input
                  id="auth-kitchen"
                  type="text"
                  value={kitchenName}
                  onChange={(e) => setKitchenName(e.target.value)}
                  placeholder="Malabar Bakehouse"
                  className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17] focus:border-[#1E5B58] focus:outline-none"
                />
              </div>
            </>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium text-[#1B1A17]">
              Email Address
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="baker@kitchen.in"
              className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17] focus:border-[#1E5B58] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-[#1B1A17]">
              Password {mode === 'register' && <span className="text-[#57534A]">(min 8 chars)</span>}
            </label>
            <input
              id="auth-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17] focus:border-[#1E5B58] focus:outline-none"
            />
          </div>

          {mode === 'register' && (
            <div>
              <label htmlFor="auth-confirm-password" className="block text-xs font-medium text-[#1B1A17]">
                Confirm Password
              </label>
              <input
                id="auth-confirm-password"
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1 w-full rounded-md border border-[#CCC5B6] bg-[#F7F4EE] px-3 py-2 text-sm text-[#1B1A17] focus:border-[#1E5B58] focus:outline-none"
              />
            </div>
          )}

          {error && (
            <p role="alert" className="rounded border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-3 py-2 text-xs text-[#B91C1C]">
              {error}
            </p>
          )}

          <div className="space-y-2">
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-md bg-[#1E5B58] px-4 py-2.5 text-sm font-semibold text-[#FAF8F4] hover:bg-[#164644] disabled:opacity-60 cursor-pointer"
            >
              {loading
                ? 'Authenticating...'
                : mode === 'login'
                  ? 'Sign In to Ledger'
                  : 'Create Kitchen Ledger'}
            </button>

            {mode === 'login' && (
              <button
                type="button"
                onClick={handleFillDemoAccount}
                className="w-full rounded-md border border-[#CCC5B6] bg-[#FAF8F4] px-4 py-2 text-xs font-medium text-[#1B1A17] hover:bg-[#EFECE4] cursor-pointer"
              >
                Fill Demo Account
              </button>
            )}
          </div>

          <p className="text-center text-xs text-[#57534A]">
            {mode === 'login' ? (
              <>
                New to MapiLedger?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className="font-semibold text-[#1E5B58] hover:underline cursor-pointer"
                >
                  Create an account
                </button>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="font-semibold text-[#1E5B58] hover:underline cursor-pointer"
                >
                  Sign in instead
                </button>
              </>
            )}
          </p>
        </form>

        <div className="mt-5 border-t border-[#E5E0D5] pt-4">
          <p className="text-xs text-[#57534A]">
            Want to inspect seeded recipes, INR unit costs, and batch margins immediately?
          </p>
          <button
            type="button"
            disabled={loading}
            onClick={handleDemo}
            className="mt-2.5 w-full rounded-md border border-[#CCC5B6] bg-[#EFECE4] px-4 py-2 text-xs font-semibold text-[#1B1A17] hover:bg-[#E5E0D5] disabled:opacity-60 cursor-pointer"
          >
            Enter Seeded Demo Kitchen (Kaveri Bakehouse)
          </button>
        </div>
      </div>
    </div>
  );
}
