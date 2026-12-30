# Cloud Backup Security Specification (`firestore.rules`)

## Data Invariants
1. Every document under `/boards/{boardId}` requires a verified Google Auth user (`email_verified == true`) and either `isAdmin()` (`chalf501@gmail.com` or doc in `/admins/{uid}`) or matching `ownerId == request.auth.uid`.
2. Every document ID path parameter is strictly validated (`isValidId()` or `isValidDateIso()`).
3. All `create` operations enforce exact required + allowed keys (`hasAll` & `hasOnly`), `ownerId == request.auth.uid`, and `createdAt == request.time && updatedAt == request.time`.
4. All `update` operations call `isValid[Entity](incoming())`, keep `ownerId` and `createdAt` immutable, require `updatedAt == request.time`, and restrict mutations via `diff(existing()).affectedKeys().hasOnly(...)`.
5. `pub` column visibility array must contain exactly 7 numbers (`0`/`1`), `pub[0] == 1`, and `pub[6] == 1` implies `pub[3] == 0`.
6. WhatsApp phone contacts (PII) are isolated inside `/boards/{boardId}/private/contacts` and accessible strictly to `isAdmin() || isBoardOwner(boardId)`.
7. `allow list` never delegates authorization to clients; it enforces `isAdmin() || resource.data.ownerId == request.auth.uid`.

## Dirty Dozen Attack Payloads (All Must Fail with `PERMISSION_DENIED`)
1. Unauthenticated write to `/boards/principal`
2. Unverified email matching admin (`email_verified: false`) writing to `/boards/principal`
3. Shadow field `{ ..., isSuperAdmin: true }` injected into `/boards/principal` create/update
4. Spoofed `ownerId: "victim-uid"` on `/boards/principal/cones/c1` create
5. Changing immutable `ownerId` on `/boards/principal/cones/c1` update
6. Invalid `pub: [1,1,1,1,1,1,1]` (both Placa and O.R. enabled simultaneously)
7. Oversized `boardId` (130 chars) or non-alphanumeric ID poisoning
8. Forged client `updatedAt` timestamp (not `request.time`)
9. Non-owner reading `/boards/principal/private/contacts` (PII)
10. Unscoped `list` query on `/boards/principal/cones` by non-owner non-admin
11. Updating `coneId` immutable key on `/boards/principal/cones/c1`
12. Direct client write to `/admins/{uid}`
