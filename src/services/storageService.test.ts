import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInMemoryStorageAdapter,
  createStorageService,
  DEMO_ACCOUNT_EMAIL,
  DEMO_ACCOUNT_PASSWORD,
  hashPasswordWithSalt,
  verifyPasswordWithSalt,
} from './storageService';

test('Web Crypto SHA-256 salted hashing never stores plaintext and verifies constant-time', async () => {
  const hash1 = await hashPasswordWithSalt('Cardamom99!');
  const hash2 = await hashPasswordWithSalt('Cardamom99!');

  assert.notEqual(hash1, 'Cardamom99!');
  assert.notEqual(hash1, hash2); // unique random per-user salt
  assert.equal(await verifyPasswordWithSalt('Cardamom99!', hash1), true);
  assert.equal(await verifyPasswordWithSalt('WrongPass99!', hash1), false);
});

test('storageService enforces sign-up validation, duplicate email protection, and demo login', async () => {
  const svc = createStorageService(createInMemoryStorageAdapter());

  await assert.rejects(
    () =>
      svc.signUp({
        fullName: 'Meera Nair',
        email: 'not-an-email',
        password: 'password123',
        confirmPassword: 'password123',
      }),
    /valid email/i
  );

  await assert.rejects(
    () =>
      svc.signUp({
        fullName: 'Meera Nair',
        email: 'meera@bake.in',
        password: 'short',
        confirmPassword: 'short',
      }),
    /at least 8 characters/i
  );

  await assert.rejects(
    () =>
      svc.signUp({
        fullName: 'Meera Nair',
        email: 'meera@bake.in',
        password: 'password123',
        confirmPassword: 'password999',
      }),
    /do not match/i
  );

  const created = await svc.signUp({
    fullName: 'Meera Nair',
    kitchenName: 'Malabar Hearth',
    email: 'meera@bake.in',
    password: 'password123',
    confirmPassword: 'password123',
  });
  assert.ok(created.user.id);
  assert.equal(created.user.email, 'meera@bake.in');

  await assert.rejects(
    () =>
      svc.signUp({
        fullName: 'Duplicate Meera',
        email: 'MEERA@BAKE.IN',
        password: 'password123',
        confirmPassword: 'password123',
      }),
    /already exists/i
  );

  await assert.rejects(
    () => svc.login({ email: 'meera@bake.in', password: 'wrongpassword' }),
    /Invalid email or password/i
  );

  const demoLogin = await svc.login({
    email: DEMO_ACCOUNT_EMAIL,
    password: DEMO_ACCOUNT_PASSWORD,
  });
  assert.equal(demoLogin.user.fullName, 'Ananya Rao');
  const demoRecords = await svc.listUserData(demoLogin.user.id);
  assert.ok(demoRecords.length >= 1);
});

test('storageService isolates userData across accounts and invalidates expired sessions', async () => {
  const svc = createStorageService(createInMemoryStorageAdapter());

  const userA = await svc.signUp({
    fullName: 'Baker Alpha',
    email: 'alpha@bake.in',
    password: 'password123',
    confirmPassword: 'password123',
  });

  const savedA = await svc.saveUserDataRecord(userA.user.id, {
    title: 'Alpha Pistachio Tart',
    category: 'Tarts',
    yieldUnits: 20,
    damagedUnits: 1,
    yieldUnitLabel: 'tarts',
    sellingPricePerUnitInr: 250,
    items: [
      { id: '1', name: 'Butter', unit: 'kg', unitCostInr: 540, quantity: 1.5, wastePct: 2 },
    ],
    totalCostInr: 826.2,
    costPerUnitInr: 43.48,
    grossMarginPct: 82.61,
  });

  svc.logout();
  assert.equal(await svc.getActiveSession(), null);

  const userB = await svc.signUp({
    fullName: 'Baker Beta',
    email: 'beta@bake.in',
    password: 'password123',
    confirmPassword: 'password123',
  });

  const betaList = await svc.listUserData(userB.user.id);
  assert.equal(betaList.length, 0);

  await assert.rejects(
    () => svc.deleteUserDataRecord(userB.user.id, savedA.id),
    /not found for current user/i
  );

  // Verify expired session token is rejected automatically
  await svc.login({
    email: 'beta@bake.in',
    password: 'password123',
    ttlMs: -5000,
  });
  assert.equal(await svc.getActiveSession(), null);
});
