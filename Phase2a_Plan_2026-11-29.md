# Phase 2a quick-create — liaised consensus plan (2026-11-29)

Consensus round: Claude, DeepSeek, Qwen, Gemini (brief: phase2a-brief.md; per-model files consensus-*.md). Naat liaised; calls below are final where models differed.

## Verified codebase facts (checked on the PC, not assumed)

- Driver: **better-sqlite3 (synchronous)**, WAL + busy_timeout=5000 already set. → Atomic single-transaction idempotency (Claude's model); no in-flight sentinel needed (Gemini's 102 dropped).
- Days belong to **sections** (sectionId NOT NULL); dates unique per itinerary across sections (findDuplicateDayDate). createDay needs sectionId + dayNumber.
- Segments: `position` (legacy tiebreaker, desktop createSegment leaves default 0), `manualPosition` (explicit ordering; reorder uses (idx+1)*1000). Day orderMode default "time" sorts by startTime. → Quick-create sets position = MAX(position)+1000, leaves manualPosition null (falls through to time). No time-based midpoint insertion (Claude's variant dropped — append matches desktop semantics and "added it, it's at the bottom").
- Segment notes column is `instructions`. API field `description` maps to it.
- zod is a dependency. db.transaction((tx) => ...) is synchronous with .returning().get().

## Decisions

**Endpoints**
- `GET /api/m/itineraries/:id` — itinerary + every date in trip range (dayId null when no row) + segments per day (display order). Trip range = min/max over section start/end dates and existing day dates; if no dates known, days list = existing days only.
- `POST /api/m/itineraries/:id/segments` — date-addressed; day find-or-create inside the same transaction (Claude/Gemini over DeepSeek's dayId-only: replays stay valid if desktop regenerates days; DeepSeek's stray-day concern answered by the range guard below).
- `DELETE /api/m/itineraries/:id/segments/:segmentId` — undo. 200 {deleted, itineraryRevision}; already-gone → deleted:false (converges).

**Day find-or-create**: find day by date across the itinerary's sections; else create in the section whose [startDate,endDate] contains the date, else the last section; no sections at all → 422 `no_sections` ("This trip isn't set up yet — add its first section on desktop."). dayNumber = (existing days with earlier date) + 1. Range guard: if section dates exist and date is outside [min,max] and no day row exists → 422 `date_out_of_range`.

**Validation** (zod strict, unknown keys rejected): type enum; title trimmed 1–120 (free_day optional → "Free day"); times `^([01]\d|2[0-3]):[0-5]\d$`; endTime requires startTime and end > start (422; overnight split across days — desktop's job); free_day rejects times (422); location ≤200; description ≤2000; date YYYY-MM-DD real calendar date.

**Idempotency** (migration 0037): idempotency_keys gains `request_hash TEXT` + `user_id INTEGER`. PK stays (key, endpoint); endpoint = concrete `METHOD /path` incl. ids. Header required, UUID format validated. Flow inside one BEGIN IMMEDIATE tx: lookup → hash differs = 409 `idempotency_conflict`; match = replay verbatim + `Idempotency-Replayed: true`; else execute, store response, commit. **Store only 2xx** (4xx/5xx leave no row). Hash = SHA-256 of canonical JSON (sorted keys, trimmed strings, "" → null). Retention 7 days; opportunistic purge on write (batched 100). DELETE uses the same machinery.

**Auth/CSRF**: requireAuth() (valid session + setup complete) → AuthError maps to 401 {code:"session_expired"}. Origin header required on mutations, must equal SITE_URL origin (403 `forbidden`). Content-Type must be application/json (415). No CORS headers. Cache-Control: no-store on all /api/m responses. Never redirect from /api/m. SW already ignores non-navigations; add explicit /api/m bypass comment/guard.

**Errors**: `{error:{code,message,fields?}}`, message always display-safe plain English. 400 bad_request / idempotency_key_required · 401 session_expired · 403 forbidden · 404 itinerary_not_found / segment_not_found · 415 unsupported_media_type · 409 idempotency_conflict · 422 validation_failed / date_out_of_range / no_sections · 500 server_error (no internals).

**Offline**: Fail fast + persisted draft (3–1 over Qwen's outbox — ghost-state risk + SW is GET-only by design). 10s AbortController. Draft + key in **sessionStorage** keyed by itinerary+date (survives the login bounce in-tab; doesn't resurrect stale intents). Offline: Save disabled, "You're offline. Your entry is kept." Unknown outcome: form locked to Try again/Cancel, same key + same body. Revisit outbox only if she reports lost entries.

**UX** (`/m/trips/[id]`): horizontal date strip + that day's segments (read-only, stops double-adding) + **+ Add** → bottom sheet. Default day: last-used this session (sessionStorage), else today in range, else first day. Type buttons first (Activity/Meal/Travel/Free Day). Chips: meal Breakfast/Lunch/Dinner (title+time 08:00/12:30/19:00), travel Transfer/Drive/Train (title), activity Excursion/Museum/Beach day (title). Title + start time (native time input) visible; end/location/notes behind "More details". Free Day = Save only. No server-invented times (DeepSeek's next-slot dropped — a visible prefilled time beats hidden magic). Post-save: sheet closes, row highlighted, 8s toast "Added 'X' to Thu Dec 3 · Undo". 401 mid-save: draft kept, go to /admin/login, return restores sheet with banner.

**Tests**: contract (every failure is JSON + right status), double-submit same key serial = one segment + replay header, hash mismatch 409, validation matrix, date_out_of_range, day find-or-create + dayNumber, revision bumps on create and delete, undo already-gone converges, Origin rejection, 401 JSON.

## Build order

1. Migration 0037 + schema (request_hash, user_id).
2. lib/mobile-api: canonical hash, idempotency tx wrapper, validation schema, day find-or-create, segment create/delete composites.
3. Routes: GET itinerary, POST segments, DELETE segment.
4. /m/trips/[id] day screen + quick-add sheet + draft persistence + undo toast.
5. Tests → preview verify (390px, end-to-end create/undo/replay) → push → prod.
6. APK (TWA) against prod; deliver to Cal.
