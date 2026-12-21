# Cadence Security Specification

## Data Invariants
1. Every document under `/users/{userId}/private/profile`, `/users/{userId}/preferences/default`, `/users/{userId}/projects/{projectId}`, and `/users/{userId}/stylePresets/{presetId}` is strictly scoped to `request.auth.uid == userId`.
2. `/publicSongs/{songId}` is readable only by authenticated users (`isSignedIn()`), contains zero PII (`email`, `photoURL`) and zero visual `style`/`styleSettings` fields, and can only be created, modified, or deleted by its creator (`createdBy == request.auth.uid`).
3. Write operations require a verified email token (`request.auth.token.email_verified == true`).
4. All document IDs (`userId`, `projectId`, `presetId`, `songId`, `profileDoc`, `prefId`, `mediaId`) match `^[a-zA-Z0-9_\-]+$` with length <= 128.
5. No arbitrary shadow fields are accepted (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly()` on update).
6. `ownerId`, `createdBy`, `visibility`, `uid`, `id`, and `createdAt` are immutable after creation; `createdAt`/`updatedAt` must match `request.time`.
7. Unbounded media/binary blobs are excluded from Firestore; `lyrics` is capped at 350 entries and `waveformPeaks` at 260 numbers; `style` maps are capped at 120 top-level keys (the client writes at most 79 so it also fits rules deployed before the cap was raised).
8. List queries on `/users/{userId}/projects` and `/users/{userId}/stylePresets` enforce `existing().ownerId == request.auth.uid`; list queries on `/publicSongs` enforce `existing().visibility == 'public'`.
9. `/mediaFiles/{mediaId}` manifests and `/mediaFiles/{mediaId}/chunks/{chunkId}` binary chunks (`payload` bytes <= 524,288 B, `chunkCount` <= 80, `sizeBytes` <= 32 MiB) can only be created/updated by the verified uploader (`ownerId == request.auth.uid`), can be read by signed-in users when `visibility == 'public'`, and cannot be deleted (`allow delete: if false`).
10. `/stylePresets/{presetId}` (presets shared across accounts) is readable (get/list) by any signed-in user, contains no PII beyond an optional `ownerName` display label (<= 80 chars), and can only be created with `ownerId == request.auth.uid` and updated or deleted by its owner (`existing().ownerId == request.auth.uid`). `id`, `ownerId` and `createdAt` are immutable; updates may only touch `ownerName`, `name`, `styleId`, `aspectRatio`, `style`, `updatedAt`. The older `/users/{userId}/stylePresets` path stays owner-only and is still read so existing presets are not lost.

## Dirty Dozen Rejection Scenarios
1. Cross-user read on `/users/victim/private/profile` or `/users/victim/stylePresets/p1` -> DENIED.
2. Cross-user write on `/users/victim/projects/proj1` or `/users/victim/stylePresets/p1` -> DENIED.
3. Cross-user update or delete on `/publicSongs/song1` where `existing().createdBy != request.auth.uid` -> DENIED.
4. Unverified email write to `/users/uid/preferences/default`, `/users/uid/stylePresets/p1`, or `/publicSongs/song1` -> DENIED.
5. Shadow field injection (`isAdmin: true`, `style: {...}` inside `/publicSongs/song1`, or extra keys on preset) -> DENIED.
6. ID poisoning (`projectId`, `presetId`, `songId`, or `mediaId` > 128 chars or containing spaces/symbols) -> DENIED.
7. Client-spoofed `createdAt` timestamp not equal to `request.time` -> DENIED.
8. Owner/creator reassignment (`ownerId` or `createdBy` mutated on update) -> DENIED.
9. Malformed style id or invalid theme enum (`styleId: "Bad Style!"` or a `styleId` over 40 chars in `stylePresets`, `theme: "neon-slop"` in preferences) -> DENIED. Style ids are validated by shape (`^[a-z0-9-]{2,40}$`), not against a list of the app's styles, so adding a style never needs a rules deploy; the app refuses to load a preset whose style it does not know.
10. Unbounded `lyrics` array (`size() > 350`) or `waveformPeaks` array (`size() > 260`) -> DENIED.
11. Unauthenticated access to any Firestore document or `/api/public-media` endpoint -> DENIED.
12. `title` or preset `name` missing or exceeding length caps (`160` / `80` chars) -> DENIED.
13. Create on `/stylePresets/p1` with `ownerId` set to another user's uid -> DENIED.
14. Update or delete on `/stylePresets/p1` where `existing().ownerId != request.auth.uid` (another account's shared preset) -> DENIED.
15. Shadow field injection on `/stylePresets/p1` (`isAdmin: true`, `email: ...`) or `ownerName` > 80 chars -> DENIED.
16. Unauthenticated get/list on `/stylePresets` -> DENIED.
