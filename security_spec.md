# Security Specification — Meridian Desk

## 1. Data Invariants
1. Every `/users/{userId}` document is private PII owned strictly by `request.auth.uid == userId`. No cross-user read or write access is permitted except verified admins.
2. Every `/orders/{orderId}` document must have `ownerId == request.auth.uid` on create and read, uses `paymentStatus == 'paid'`, and is immutable once created (no client updates or deletes).
3. Every `/licenses/{licenseId}` document must have `ownerId == request.auth.uid`, a valid `MRDN-XXXX-XXXX-XXXX` license key format, bounded `seatLimit` (1–5) and `activations` array (max 5), and server timestamps (`request.time`).
4. Once a license reaches terminal status `revoked`, only an admin can alter it; regular owners cannot reactivate a revoked key or mutate immutable fields (`ownerId`, `orderId`, `productId`, `planType`, `createdAt`, `seatLimit`).
5. `/admins/{userId}` is strictly read-only for clients to prevent self-assigned privilege escalation.

## 2. Dirty Dozen Adversarial Payloads
1. **Cross-User Profile Read**: User B attempts `get /users/userA`. Must return `PERMISSION_DENIED`.
2. **Shadow Field Injection on Profile**: User A writes `{ isAdmin: true, ...validProfile }` to `/users/userA`. Rejected by `keys().hasOnly(...)`.
3. **Forged Owner on Order**: User A creates `/orders/ord_1` with `ownerId: 'userB'`. Rejected by `data.ownerId == request.auth.uid`.
4. **Order Mutation After Creation**: User A updates `totalCents` on `/orders/ord_1`. Rejected (`allow update: if false`).
5. **Fake Timestamp Spoofing**: User A creates `/licenses/lic_1` with `createdAt: '2020-01-01'`. Rejected (`incoming().createdAt == request.time`).
6. **Invalid License Key Format**: User A creates license with `licenseKey: 'FREE-KEY'`. Rejected by regex guard `^MRDN-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$`.
7. **Seat Limit Inflation**: User A updates `seatLimit` from 1 to 99. Rejected by action-based `affectedKeys().hasOnly(...)`.
8. **Activation Array Flooding**: User A pushes 50 entries into `activations`. Rejected by `data.activations.size() <= 5`.
9. **Reactivating Revoked License**: User A sets `status: 'active'` on a license whose existing `status == 'revoked'`. Rejected by terminal state guard.
10. **Unverified Admin Email Spoof**: Caller claims admin email with `email_verified: false`. Rejected by `request.auth.token.email_verified == true`.
11. **Unscoped List Scraping**: User A runs `list /licenses` without `where('ownerId', '==', uid)`. Rejected by `allow list: if isSignedIn() && resource.data.ownerId == request.auth.uid`.
12. **Self-Assigned Admin Record**: User A creates `/admins/userA`. Rejected (`allow write: if false`).
