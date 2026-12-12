# MapiLedger Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Default Deny Catch-All:** Any collection or document outside `/users/{userId}` and `/users/{userId}/simulations/{simulationId}` is strictly denied.
2. **PII Isolation (`users/{userId}`):** `email`, `fullName`, and `kitchenName` are readable and writable strictly by the verified owner (`request.auth.uid == userId`). Blanket `list` queries across `/users` are forbidden.
3. **Master Gate (`simulations/{simulationId}`):** A simulation document cannot exist or be read/written unless the parent `/users/{userId}` document exists and belongs to `request.auth.uid`.
4. **Immutable Ownership & Creation Timestamps:** `uid`, `userId`, `id`, and `createdAt` cannot be modified after creation. `createdAt == request.time` on create; `updatedAt == request.time` on every write.
5. **Bounded Arrays & Strict Keys:** `items` array in `RecipeSimulation` is bounded to `1..50` elements and checked at element level (`items[0] is map`). Shadow/ghost keys are rejected via `hasOnly()`.
6. **Verified Email Requirement:** All writes require `request.auth.token.email_verified == true`.
7. **Server-Enforced List Queries:** `allow list` evaluates `request.auth.uid == userId && resource.data.userId == request.auth.uid` without delegating trust to client query filters.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Identity Spoofing (Create User):** Authenticated as `uid_A`, attempting to write `/users/uid_A` with `{ uid: "uid_B" }`. Expected: `PERMISSION_DENIED`.
2. **Cross-Tenant PII Read:** Authenticated as `uid_A`, attempting `get(/users/uid_B)`. Expected: `PERMISSION_DENIED`.
3. **Blanket Users List Scrape:** Authenticated as `uid_A`, attempting `list(/users)`. Expected: `PERMISSION_DENIED`.
4. **Unverified Email Write:** Authenticated with `email_verified: false`, attempting to create `/users/uid_A`. Expected: `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection:** Authenticated as `uid_A`, writing `/users/uid_A` with extra field `{ isAdmin: true }`. Expected: `PERMISSION_DENIED`.
6. **Self-Assigned Paid Tier Escalation:** Authenticated as `uid_A`, updating `/users/uid_A` with `planTier: "bakehouse"` (forbidden in client update allowed keys). Expected: `PERMISSION_DENIED`.
7. **Orphaned Simulation Write:** Authenticated as `uid_A`, writing `/users/uid_A/simulations/sim_1` when `/users/uid_A` does not exist. Expected: `PERMISSION_DENIED`.
8. **ID Poisoning / Path Traversal:** Attempting to write `/users/uid_A/simulations/${"a".repeat(200)}` or `bad$id!`. Expected: `PERMISSION_DENIED`.
9. **Client-Forged Timestamp:** Writing `createdAt: "2020-01-01T00:00:00Z"` instead of server `request.time`. Expected: `PERMISSION_DENIED`.
10. **Immutable Field Tamper on Update:** Updating `/users/uid_A/simulations/sim_1` while altering `userId` or `createdAt`. Expected: `PERMISSION_DENIED`.
11. **Unbounded Array / Resource Exhaustion:** Writing `items` array with 51+ entries or invalid type `items: ["bad"]` on `RecipeSimulation`. Expected: `PERMISSION_DENIED`.
12. **Value Poisoning on Update:** Updating `title` on `RecipeSimulation` with an oversized string (`length > 120`) or non-string value. Expected: `PERMISSION_DENIED`.
