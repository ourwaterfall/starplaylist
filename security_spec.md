# Cadence Security Specification

## Data Invariants
1. Every document under `/users/{userId}/private/profile`, `/users/{userId}/preferences/default`, and `/users/{userId}/projects/{projectId}` is strictly scoped to `request.auth.uid == userId`.
2. Write operations require a verified email token (`request.auth.token.email_verified == true`).
3. All document IDs (`userId`, `projectId`, `profileDoc`, `prefId`) match `^[a-zA-Z0-9_\-]+$` with length <= 128.
4. No arbitrary shadow fields are accepted (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly()` on update).
5. `ownerId`, `uid`, `id`, and `createdAt` are immutable after creation; `createdAt`/`updatedAt` must match `request.time`.
6. Unbounded media/binary blobs are excluded from Firestore; `lyrics` is capped at 350 entries and `waveformPeaks` at 260 numbers.
7. List queries on `/users/{userId}/projects` enforce `existing().ownerId == request.auth.uid`.

## Dirty Dozen Rejection Scenarios
1. Cross-user read on `/users/victim/private/profile` -> DENIED.
2. Cross-user write on `/users/victim/projects/proj1` -> DENIED.
3. Unverified email write to `/users/uid/preferences/default` -> DENIED.
4. Shadow field injection (`isAdmin: true`) on project create -> DENIED.
5. ID poisoning (`projectId` > 128 chars or containing spaces/symbols) -> DENIED.
6. Client-spoofed `createdAt` timestamp not equal to `request.time` -> DENIED.
7. Owner reassignment (`ownerId` mutated on project update) -> DENIED.
8. Invalid theme enum (`theme: "neon-slop"`) in preferences -> DENIED.
9. Unbounded `lyrics` array (`size() > 350`) -> DENIED.
10. Unbounded `waveformPeaks` array (`size() > 260`) -> DENIED.
11. Unauthenticated access to any document -> DENIED by default-deny catch-all.
12. `title` missing or exceeding 160 chars -> DENIED.
