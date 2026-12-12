import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { UserSimulationRecord } from '../services/storageService';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const googleAuthProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);
export const logOut = () => signOut(auth);

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('User must be signed in.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}

// Validation constraints synchronized with firebase-blueprint.json
const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeSafeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned && VALID_ID_REGEX.test(cleaned) ? cleaned : `sim-${Date.now()}`;
}

export async function ensureFirestoreUserProfile(
  firebaseUser: FirebaseUser,
  kitchenNameInput?: string
): Promise<void> {
  const uid = firebaseUser.uid;
  if (!VALID_ID_REGEX.test(uid) || uid.length > 128) {
    throw new Error('Invalid Firebase UID format.');
  }

  const email = (firebaseUser.email ?? '').trim().toLowerCase().slice(0, 120);
  if (!EMAIL_REGEX.test(email)) {
    throw new Error('Verified email address is required.');
  }

  const fullName = (firebaseUser.displayName?.trim() || email.split('@')[0] || 'Baker').slice(0, 80);
  const kitchenName = (kitchenNameInput?.trim() || `${fullName}'s Kitchen`).slice(0, 100);
  const docPath = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  let snap;
  try {
    snap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }

  if (!snap.exists()) {
    try {
      await setDoc(ref, {
        uid,
        email,
        fullName,
        kitchenName,
        planTier: 'starter',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  } else {
    try {
      await updateDoc(ref, {
        email,
        fullName,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  }
}

export async function listFirestoreSimulations(uid: string): Promise<UserSimulationRecord[]> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) {
    return [];
  }
  const collectionPath = `users/${uid}/simulations`;
  try {
    const q = query(
      collection(db, 'users', uid, 'simulations'),
      where('userId', '==', uid),
      limit(50)
    );
    const snapshot = await getDocs(q);
    return snapshot.docs
      .map((d) => {
        const data = d.data();
        const updatedTs = data.updatedAt;
        const updatedIso =
          updatedTs instanceof Timestamp
            ? updatedTs.toDate().toISOString()
            : new Date().toISOString();
        return {
          id: String(data.id ?? d.id),
          userId: String(data.userId ?? uid),
          title: String(data.title ?? 'Untitled Simulation'),
          category: String(data.category ?? 'Bakery'),
          yieldUnits: Number(data.yieldUnits ?? 1),
          damagedUnits: Number(data.damagedUnits ?? 0),
          yieldUnitLabel: String(data.yieldUnitLabel ?? 'units'),
          sellingPricePerUnitInr: Number(data.sellingPricePerUnitInr ?? 0),
          items: Array.isArray(data.items) ? data.items : [],
          totalCostInr: Number(data.totalCostInr ?? 0),
          costPerUnitInr: Number(data.costPerUnitInr ?? 0),
          grossMarginPct: Number(data.grossMarginPct ?? 0),
          updatedAt: updatedIso,
        } as UserSimulationRecord;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionPath);
  }
}

export async function saveFirestoreSimulation(
  uid: string,
  payload: Omit<UserSimulationRecord, 'id' | 'userId' | 'updatedAt'> & { id?: string }
): Promise<UserSimulationRecord> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) {
    throw new Error('Firebase authentication required to save cloud simulation.');
  }

  await ensureFirestoreUserProfile(auth.currentUser);

  const simId = sanitizeSafeId(
    payload.id ??
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `sim-${Date.now()}`)
  );

  const docPath = `users/${uid}/simulations/${simId}`;
  const docRef = doc(db, 'users', uid, 'simulations', simId);

  const boundedItems = payload.items.slice(0, 50).map((item) => ({
    id: String(item.id).slice(0, 64),
    name: String(item.name).trim().slice(0, 100) || 'Ingredient',
    unit: item.unit,
    unitCostInr: Math.max(0, Number(item.unitCostInr) || 0),
    quantity: Math.max(0, Number(item.quantity) || 0),
    wastePct: Math.max(0, Math.min(100, Number(item.wastePct) || 0)),
  }));

  if (boundedItems.length === 0) {
    throw new Error('Add at least one ingredient before saving.');
  }

  const yieldUnits = Math.max(1, Math.min(100000, Math.round(payload.yieldUnits)));
  const damagedUnits = Math.max(0, Math.min(yieldUnits - 1, Math.round(payload.damagedUnits)));

  let existingSnap;
  try {
    existingSnap = await getDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }

  const sanitizedData = {
    id: simId,
    userId: uid,
    title: payload.title.trim().slice(0, 120) || 'Untitled Simulation',
    category: payload.category.trim().slice(0, 60) || 'Bakery',
    yieldUnits,
    damagedUnits,
    yieldUnitLabel: payload.yieldUnitLabel.trim().slice(0, 30) || 'units',
    sellingPricePerUnitInr: Math.max(0, Math.min(1000000, Number(payload.sellingPricePerUnitInr) || 0)),
    items: boundedItems,
    totalCostInr: Math.max(0, Number(payload.totalCostInr) || 0),
    costPerUnitInr: Math.max(0, Number(payload.costPerUnitInr) || 0),
    grossMarginPct: Math.max(-1000, Math.min(100, Number(payload.grossMarginPct) || 0)),
  };

  if (!existingSnap.exists()) {
    try {
      await setDoc(docRef, {
        ...sanitizedData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  } else {
    try {
      await updateDoc(docRef, {
        title: sanitizedData.title,
        category: sanitizedData.category,
        yieldUnits: sanitizedData.yieldUnits,
        damagedUnits: sanitizedData.damagedUnits,
        yieldUnitLabel: sanitizedData.yieldUnitLabel,
        sellingPricePerUnitInr: sanitizedData.sellingPricePerUnitInr,
        items: sanitizedData.items,
        totalCostInr: sanitizedData.totalCostInr,
        costPerUnitInr: sanitizedData.costPerUnitInr,
        grossMarginPct: sanitizedData.grossMarginPct,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  }

  return {
    ...sanitizedData,
    updatedAt: new Date().toISOString(),
  };
}

export async function deleteFirestoreSimulation(uid: string, simId: string): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) {
    throw new Error('Firebase authentication required.');
  }
  const safeId = sanitizeSafeId(simId);
  const docPath = `users/${uid}/simulations/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'simulations', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}
