import type { IngredientUnit } from '../types/ledger';

export interface StoredUser {
  id: string;
  fullName: string;
  kitchenName: string;
  email: string;
  passwordHash: string;
  createdAt: string;
}

export type PublicStoredUser = Omit<StoredUser, 'passwordHash'>;

export interface SimulatedIngredientLine {
  id: string;
  name: string;
  unit: IngredientUnit;
  unitCostInr: number;
  quantity: number;
  wastePct: number;
}

export interface UserSimulationRecord {
  id: string;
  userId: string;
  title: string;
  category: string;
  yieldUnits: number;
  damagedUnits: number;
  yieldUnitLabel: string;
  sellingPricePerUnitInr: number;
  items: SimulatedIngredientLine[];
  totalCostInr: number;
  costPerUnitInr: number;
  grossMarginPct: number;
  updatedAt: string;
}

export interface ClientSession {
  token: string;
  userId: string;
  expiresAt: number;
}

export interface StorageBackendAdapter {
  getAllUsers(): Promise<StoredUser[]>;
  getUserById(id: string): Promise<StoredUser | null>;
  getUserByEmail(email: string): Promise<StoredUser | null>;
  putUser(user: StoredUser): Promise<void>;
  getUserDataByUserId(userId: string): Promise<UserSimulationRecord[]>;
  getUserDataById(id: string): Promise<UserSimulationRecord | null>;
  putUserData(record: UserSimulationRecord): Promise<void>;
  deleteUserData(id: string): Promise<void>;
  getSessionRaw(): string | null;
  setSessionRaw(value: string | null): void;
}

const DB_NAME = 'mapiledger_client_db';
const DB_VERSION = 1;
const USERS_STORE = 'users';
const USER_DATA_STORE = 'userData';
const SESSION_STORAGE_KEY = 'mapiledger_local_session';
const DEFAULT_SESSION_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours

export const DEMO_ACCOUNT_EMAIL = 'demo@mapiledger.in';
export const DEMO_ACCOUNT_PASSWORD = 'mapiledger-demo-kitchen';

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function generateUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = toHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Hashes password with per-user 16-byte salt using browser Web Crypto SHA-256.
 */
export async function hashPasswordWithSalt(
  password: string,
  providedSaltHex?: string
): Promise<string> {
  const saltHex =
    providedSaltHex ??
    toHex(globalThis.crypto.getRandomValues(new Uint8Array(16)));
  const encoded = new TextEncoder().encode(`${saltHex}:${password}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  const hashHex = toHex(new Uint8Array(digest));
  return `${saltHex}:${hashHex}`;
}

export async function verifyPasswordWithSalt(
  password: string,
  storedPasswordHash: string
): Promise<boolean> {
  const parts = storedPasswordHash.split(':');
  if (parts.length !== 2) return false;
  const [saltHex, expectedHashHex] = parts;
  if (!saltHex || !expectedHashHex) return false;
  const candidate = await hashPasswordWithSalt(password, saltHex);
  const candidateHashHex = candidate.split(':')[1] ?? '';
  return constantTimeHexEqual(expectedHashHex, candidateHashHex);
}

function openIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(USERS_STORE)) {
        const usersStore = db.createObjectStore(USERS_STORE, { keyPath: 'id' });
        usersStore.createIndex('email', 'email', { unique: true });
      }
      if (!db.objectStoreNames.contains(USER_DATA_STORE)) {
        const userDataStore = db.createObjectStore(USER_DATA_STORE, { keyPath: 'id' });
        userDataStore.createIndex('userId', 'userId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB.'));
  });
}

function wrapRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB operation failed.'));
  });
}

function createIndexedDbAdapter(): StorageBackendAdapter {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const getDb = () => {
    if (!dbPromise) {
      dbPromise = openIndexedDb();
    }
    return dbPromise;
  };

  return {
    async getAllUsers() {
      const db = await getDb();
      const tx = db.transaction(USERS_STORE, 'readonly');
      return wrapRequest(tx.objectStore(USERS_STORE).getAll()) as Promise<StoredUser[]>;
    },
    async getUserById(id: string) {
      const db = await getDb();
      const tx = db.transaction(USERS_STORE, 'readonly');
      const result = await wrapRequest(tx.objectStore(USERS_STORE).get(id));
      return (result as StoredUser | undefined) ?? null;
    },
    async getUserByEmail(email: string) {
      const db = await getDb();
      const tx = db.transaction(USERS_STORE, 'readonly');
      const idx = tx.objectStore(USERS_STORE).index('email');
      const result = await wrapRequest(idx.get(email.trim().toLowerCase()));
      return (result as StoredUser | undefined) ?? null;
    },
    async putUser(user: StoredUser) {
      const db = await getDb();
      const tx = db.transaction(USERS_STORE, 'readwrite');
      await wrapRequest(tx.objectStore(USERS_STORE).put(user));
    },
    async getUserDataByUserId(userId: string) {
      const db = await getDb();
      const tx = db.transaction(USER_DATA_STORE, 'readonly');
      const idx = tx.objectStore(USER_DATA_STORE).index('userId');
      const rows = (await wrapRequest(idx.getAll(userId))) as UserSimulationRecord[];
      return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    async getUserDataById(id: string) {
      const db = await getDb();
      const tx = db.transaction(USER_DATA_STORE, 'readonly');
      const result = await wrapRequest(tx.objectStore(USER_DATA_STORE).get(id));
      return (result as UserSimulationRecord | undefined) ?? null;
    },
    async putUserData(record: UserSimulationRecord) {
      const db = await getDb();
      const tx = db.transaction(USER_DATA_STORE, 'readwrite');
      await wrapRequest(tx.objectStore(USER_DATA_STORE).put(record));
    },
    async deleteUserData(id: string) {
      const db = await getDb();
      const tx = db.transaction(USER_DATA_STORE, 'readwrite');
      await wrapRequest(tx.objectStore(USER_DATA_STORE).delete(id));
    },
    getSessionRaw() {
      if (typeof sessionStorage === 'undefined') return null;
      return sessionStorage.getItem(SESSION_STORAGE_KEY);
    },
    setSessionRaw(value: string | null) {
      if (typeof sessionStorage === 'undefined') return;
      if (value === null) {
        sessionStorage.removeItem(SESSION_STORAGE_KEY);
      } else {
        sessionStorage.setItem(SESSION_STORAGE_KEY, value);
      }
    },
  };
}

export function createInMemoryStorageAdapter(): StorageBackendAdapter {
  const users = new Map<string, StoredUser>();
  const userData = new Map<string, UserSimulationRecord>();
  let sessionRaw: string | null = null;

  return {
    async getAllUsers() {
      return Array.from(users.values());
    },
    async getUserById(id: string) {
      return users.get(id) ?? null;
    },
    async getUserByEmail(email: string) {
      const normalized = email.trim().toLowerCase();
      for (const u of users.values()) {
        if (u.email === normalized) return u;
      }
      return null;
    },
    async putUser(user: StoredUser) {
      users.set(user.id, user);
    },
    async getUserDataByUserId(userId: string) {
      return Array.from(userData.values())
        .filter((r) => r.userId === userId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    async getUserDataById(id: string) {
      return userData.get(id) ?? null;
    },
    async putUserData(record: UserSimulationRecord) {
      userData.set(record.id, record);
    },
    async deleteUserData(id: string) {
      userData.delete(id);
    },
    getSessionRaw() {
      return sessionRaw;
    },
    setSessionRaw(value: string | null) {
      sessionRaw = value;
    },
  };
}

function toPublicUser(user: StoredUser): PublicStoredUser {
  const { passwordHash: _ignored, ...rest } = user;
  return rest;
}

export function createStorageService(adapter?: StorageBackendAdapter) {
  const backend: StorageBackendAdapter =
    adapter ??
    (typeof indexedDB !== 'undefined'
      ? createIndexedDbAdapter()
      : createInMemoryStorageAdapter());

  let seedPromise: Promise<void> | null = null;

  async function ensureSeedDemoAccount(): Promise<void> {
    if (!seedPromise) {
      seedPromise = (async () => {
        const existing = await backend.getUserByEmail(DEMO_ACCOUNT_EMAIL);
        if (existing) return;

        const demoId = generateUuid();
        const passwordHash = await hashPasswordWithSalt(DEMO_ACCOUNT_PASSWORD);
        await backend.putUser({
          id: demoId,
          fullName: 'Ananya Rao',
          kitchenName: 'Kaveri Bakehouse & Roastery',
          email: DEMO_ACCOUNT_EMAIL,
          passwordHash,
          createdAt: new Date().toISOString(),
        });

        await backend.putUserData({
          id: generateUuid(),
          userId: demoId,
          title: 'Cardamom Pistachio Tres Leches (Festive 48-Tub Run)',
          category: 'Cold Desserts',
          yieldUnits: 48,
          damagedUnits: 2,
          yieldUnitLabel: 'tubs',
          sellingPricePerUnitInr: 220,
          items: [
            { id: 'sim-1', name: 'Refined Bakery Flour (Maida)', unit: 'kg', unitCostInr: 58, quantity: 3.6, wastePct: 3 },
            { id: 'sim-2', name: 'Fine Castor Sugar', unit: 'kg', unitCostInr: 64, quantity: 1.8, wastePct: 2 },
            { id: 'sim-3', name: 'Fresh Dairy Cream (25% Fat)', unit: 'L', unitCostInr: 240, quantity: 4.2, wastePct: 4 },
            { id: 'sim-4', name: 'Roasted Pistachio Slivers', unit: 'g', unitCostInr: 1.85, quantity: 240, wastePct: 3 },
            { id: 'sim-5', name: 'Food-Grade Kraft Tubs (250ml)', unit: 'pcs', unitCostInr: 14.5, quantity: 48, wastePct: 4 },
          ],
          totalCostInr: 2561.78,
          costPerUnitInr: 55.69,
          grossMarginPct: 74.69,
          updatedAt: new Date().toISOString(),
        });
      })().catch((err) => {
        seedPromise = null;
        throw err;
      });
    }
    return seedPromise;
  }

  function writeSession(userId: string, ttlMs = DEFAULT_SESSION_TTL_MS): ClientSession {
    const tokenBytes = globalThis.crypto.getRandomValues(new Uint8Array(24));
    const session: ClientSession = {
      token: toHex(tokenBytes),
      userId,
      expiresAt: Date.now() + ttlMs,
    };
    backend.setSessionRaw(JSON.stringify(session));
    return session;
  }

  return {
    async ensureSeedDemo(): Promise<void> {
      await ensureSeedDemoAccount();
    },

    async getActiveSession(): Promise<{ session: ClientSession; user: PublicStoredUser } | null> {
      await ensureSeedDemoAccount();
      const raw = backend.getSessionRaw();
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw) as Partial<ClientSession>;
        if (!parsed.token || !parsed.userId || typeof parsed.expiresAt !== 'number') {
          backend.setSessionRaw(null);
          return null;
        }
        if (Date.now() >= parsed.expiresAt) {
          backend.setSessionRaw(null);
          return null;
        }
        const user = await backend.getUserById(parsed.userId);
        if (!user) {
          backend.setSessionRaw(null);
          return null;
        }
        return {
          session: {
            token: parsed.token,
            userId: parsed.userId,
            expiresAt: parsed.expiresAt,
          },
          user: toPublicUser(user),
        };
      } catch {
        backend.setSessionRaw(null);
        return null;
      }
    },

    async signUp(input: {
      fullName: string;
      kitchenName?: string;
      email: string;
      password: string;
      confirmPassword: string;
    }): Promise<{ user: PublicStoredUser; session: ClientSession }> {
      await ensureSeedDemoAccount();
      const normalizedEmail = input.email.trim().toLowerCase();
      const fullName = input.fullName.trim();
      const kitchenName = (input.kitchenName ?? `${fullName}'s Kitchen`).trim();

      if (fullName.length < 2) {
        throw new Error('Please enter your full name.');
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        throw new Error('Please enter a valid email address.');
      }
      if (input.password.length < 8) {
        throw new Error('Password must be at least 8 characters.');
      }
      if (input.password !== input.confirmPassword) {
        throw new Error('Passwords do not match.');
      }

      const duplicate = await backend.getUserByEmail(normalizedEmail);
      if (duplicate) {
        throw new Error('An account with this email already exists.');
      }

      const passwordHash = await hashPasswordWithSalt(input.password);
      const user: StoredUser = {
        id: generateUuid(),
        fullName,
        kitchenName,
        email: normalizedEmail,
        passwordHash,
        createdAt: new Date().toISOString(),
      };
      await backend.putUser(user);
      const session = writeSession(user.id);
      return { user: toPublicUser(user), session };
    },

    async login(input: {
      email: string;
      password: string;
      ttlMs?: number;
    }): Promise<{ user: PublicStoredUser; session: ClientSession }> {
      await ensureSeedDemoAccount();
      const normalizedEmail = input.email.trim().toLowerCase();
      if (!normalizedEmail || !input.password) {
        throw new Error('Please enter both email and password.');
      }
      const user = await backend.getUserByEmail(normalizedEmail);
      if (!user) {
        throw new Error('Invalid email or password.');
      }
      const valid = await verifyPasswordWithSalt(input.password, user.passwordHash);
      if (!valid) {
        throw new Error('Invalid email or password.');
      }
      const session = writeSession(user.id, input.ttlMs);
      return { user: toPublicUser(user), session };
    },

    /**
     * Ensures a matching local IndexedDB user profile exists after server-verified authentication.
     */
    async syncServerAuthenticatedUser(input: {
      email: string;
      fullName: string;
      kitchenName: string;
      passwordForNewRecord?: string;
    }): Promise<{ user: PublicStoredUser; session: ClientSession }> {
      await ensureSeedDemoAccount();
      const normalizedEmail = input.email.trim().toLowerCase();
      let user = await backend.getUserByEmail(normalizedEmail);
      if (!user) {
        const randomSecret =
          input.passwordForNewRecord ??
          toHex(globalThis.crypto.getRandomValues(new Uint8Array(16)));
        user = {
          id: generateUuid(),
          fullName: input.fullName.trim(),
          kitchenName: input.kitchenName.trim(),
          email: normalizedEmail,
          passwordHash: await hashPasswordWithSalt(randomSecret),
          createdAt: new Date().toISOString(),
        };
        await backend.putUser(user);
      }
      const session = writeSession(user.id);
      return { user: toPublicUser(user), session };
    },

    logout(): void {
      backend.setSessionRaw(null);
    },

    async listUserData(userId: string): Promise<UserSimulationRecord[]> {
      if (!userId) return [];
      return backend.getUserDataByUserId(userId);
    },

    async saveUserDataRecord(
      userId: string,
      payload: Omit<UserSimulationRecord, 'id' | 'userId' | 'updatedAt'> & { id?: string }
    ): Promise<UserSimulationRecord> {
      if (!userId) {
        throw new Error('Active user session required to save records.');
      }
      if (payload.id) {
        const existing = await backend.getUserDataById(payload.id);
        if (existing && existing.userId !== userId) {
          throw new Error('Cannot modify another user’s saved simulation.');
        }
      }

      const record: UserSimulationRecord = {
        ...payload,
        id: payload.id ?? generateUuid(),
        userId,
        updatedAt: new Date().toISOString(),
      };
      await backend.putUserData(record);
      return record;
    },

    async deleteUserDataRecord(userId: string, recordId: string): Promise<void> {
      const existing = await backend.getUserDataById(recordId);
      if (!existing || existing.userId !== userId) {
        throw new Error('Simulation record not found for current user.');
      }
      await backend.deleteUserData(recordId);
    },
  };
}

export const storageService = createStorageService();
