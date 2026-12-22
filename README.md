# Pagirvu Nanbar (பகிர்வு நண்பர்)

A self-hostable, mobile-first installable PWA for **closed-circle neighbourhood tool and skill sharing** in **Tamil and English**.

- **No ads, no tracking, no third-party CDNs, no data sales, no payments handled by the app.**
- **App name lives in one config constant:** [shared/config.ts](shared/config.ts) (`APP_CONFIG.name`, `APP_CONFIG.nameTa`, `APP_CONFIG.shortName`).
- **Built-in neutral reminder engine:** vendored in [packages/reminder-engine](packages/reminder-engine) (reused from `@veedu/reminder-engine` with quiet hours, snooze limits, escalation levels, digests, and RFC 5545 iCalendar feeds).

> **Important Disclaimer:** Pagirvu Nanbar only keeps neutral records. Lending items and exchanging skills happen strictly at members' own risk. **This app is not insurance, never processes payments, does not vet or certify skills, and provides no legal advice.** Its plain-language privacy notice is aligned with India's Digital Personal Data Protection (DPDP) Act, 2023 as a product practice and is **not legal advice**.

---

## Quick Start (First Run with Demo Data)

Requires Node.js 22+ (uses built-in `node:sqlite` — zero native compilation!).

```bash
npm install
npm run build
npm start
```

Open `http://localhost:3000`. On first run, the server automatically seeds a fictional 40-flat circle:
- **Circle:** Kaveri Enclave (40 Flats), Mylapore, Chennai (`circ_kaveri`)
- **Demo Admin:** `a101@kaveri.local` / `demo1234`
- **Demo Member:** `b203@kaveri.local` / `demo1234`
- **Active Demo Invite Code:** `KAVE-RI40-MYLP`
- **Contents:** 60 items (50 member-owned + 10 Association Shelf with QR asset codes and maintenance logs), 15 skills, active & overdue loans, a resolved issue, an open request board, a Northeast Monsoon prep drive, and a synthetic pilot interview baseline.

### Single-Container Self-Hosting (Docker)

```bash
docker compose up --build -d
```

SQLite database and EXIF-stripped photos persist inside the `/data` volume (`pagirvu-data`). Set `SEED_DEMO=false` for a blank production circle.

### Running Tests

```bash
npm run typecheck
npm test
```

---

## Features & Architecture

1. **Closed Circles & RBAC** — Invite code/QR joining, optional admin approval, flat verification, editable bilingual rules templates, member leave (removes their listings), multi-circle support.
2. **Minimum Personal Data & Contact Hiding** — Only display name, flat/block, preferred language, and optional phone. Member directory never exposes phone numbers. Phone numbers appear **only** to the other party of an accepted active loan, and are hidden again once returned.
3. **Bilingual Items & Tamil Transliteration Search** — 11 categories, automatic risk-tier detection (power tools, ladders, pressure cookers, gas/electrical), safety acknowledgements, prohibited-items enforcement, duplicate hints, Quick Add, Bulk CSV Add, and search across Tamil Unicode, English, and Tanglish (`drill` / `துளையிடும்` / `thulai`, `ladder` / `ஏணி` / `eani`).
4. **EXIF/GPS Stripping & Media Safety** — Pure-TypeScript magic-byte validator and metadata stripper removes JPEG APP1–APP15/EXIF/GPS/COM, PNG text/eXIf/tIME, and WebP EXIF/XMP chunks on upload, with size limits and CSP `default-src 'self'`.
5. **Requests, Ranked Matching & Booking Conflicts** — Matches requests against circle items (availability, same block, past lending, association shelf), prevents overlapping bookings (`409 Conflict`), auto-expires stale requests, and generates circle-member-only WhatsApp share links.
6. **Neutral Handover & Return Records** — Dual confirmation state machine with photos, checklists, and condition timestamps. Private thank-you notes only — no public star ratings, rankings, or late-borrower lists.
7. **Reminders & Quiet Hours** — Powered by `@pagirvu/reminder-engine`: quiet hours (default 10 PM–7 AM), snooze limit (`3/3`), gentle escalations, weekly digest, and WhatsApp/SMS click-to-chat links (zero messaging provider required).
8. **Association Shelf** — Community-owned tools with custodian role, printable Homebox-style QR label sheet, and maintenance/repair logs.
9. **Skills Board** — Offers & requests, free / volunteer / own-rate notes (no app fee), skill-swap suggestions, licensing reminders for electrical/repair work, and safeguarding notes for activities involving minors.
10. **Private Issue Resolution** — Neutral logs with timestamps, proposed fix options (`repair`, `replace`, `apology`, `nothing`), and optional admin mediation. Never decides fault or assigns penalties.
11. **Tamil Voice Request Entry** — Server adapters for **Bhashini**, **Sarvam AI**, and an **offline fallback** (works via browser Web Speech API or quick Tamil/English phrase templates). Always opens a **Confirm Screen** before posting.
12. **iCalendar (`.ics`) Feeds** — Revocable opaque token feeds for members' loans and item availability (no personal phone numbers or borrower identities leaked).
13. **Optional AI Helper (Off by Default)** — Local Ollama or deterministic local phrase helper for polite message drafts, TA↔EN translation hints, and category suggestion. Always shows minimized `<untrusted_user_text>` payload and guards against prompt injection. Never decides disputes.
14. **DPDP Act Privacy Tools** — Plain-language Tamil & English notice, member JSON export (`/api/auth/me/export`), and full account/listing deletion (`/api/auth/me`).

---

## How to Start a Real Circle

1. Deploy the container (`docker compose up -d`) with `SEED_DEMO=false` and a strong `SESSION_SECRET`.
2. Register the first admin flat and create a circle with your apartment/street name, area, quiet hours, default borrowing period, and prohibited items list.
3. Review the Tamil & English starter rules with the association committee.
4. Generate a revocable invite code & printable QR poster from **Circle → Members → Invite neighbours**.
5. Add 5–10 Association Shelf items first (folding chairs, wheelchair, ladder, drill, monsoon lantern) and print QR labels from **Items → QR Labels**.

---

## References Studied (Original Implementation)

- **Peerby** & **Nextdoor** — Request-first sharing UX and neighbour offer matching.
- **Streetbank** — Checked status: shut down on **March 1, 2024**; studied historical item + skill sharing concepts only.
- **myTurn** — Library-of-things checkout, maintenance logs, and reservation calendars.
- **Homebox** — Unified asset ID (`KE-ASC-001`) and printable QR label design.
- **MyGate / ApnaComplex** — Block/flat coordination conventions for Indian apartment societies.
- **RFC 5545 (iCalendar)** & **WhatsApp `wa.me` click-to-chat** — Zero-vendor sharing and calendar sync.

---

## Evaluation Status & Honest Limitations

### Automated Verification (Completed)
- **Authorization & Privacy Isolation Test Suite:** **28/28 passing** (`npm test`) — verifies `401` unauthenticated and `403` non-member isolation across circles, items, members, requests, loans, issues, skills, and dashboard; verifies phone numbers are absent from directory and auto-hidden after return; verifies JPEG EXIF/GPS stripping; verifies CSP `default-src 'self'`, `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer`, and `robots.txt` disallow-all.
- **Zero Third-Party Trackers:** Built CSS/JS bundles and system/local Tamil font stacks make **zero** external network requests.

### Field Evaluation Tooling Built (Pending Real-World Pilot)
No synthetic data is represented as real resident research. The app ships with built-in admin tooling (`/api/circles/:id/pilot` + CSV export) to run and record:
- **8-week apartment pilot** comparing fulfilled rate, time to fulfil, on-time return rate, incidents, and repeat usage against the prior WhatsApp-group baseline.
- **Adoption study** (10+ residents, including older adults and non-technical users) recording barriers, privacy concerns, trust notes, and unused features.
- **Matching precision** across 100 real requests and **reminder delivery** across 5+ Android phone models.
- **Usability timings** (time to list an item, post a voice request, and complete a handover) in Tamil and English.

### Known Limits
- **Voice ASR without API keys:** Offline mode uses browser Web Speech API (Chrome Android) or quick phrase templates. Server admins can enable Bhashini (`BHASHINI_API_KEY`, `BHASHINI_ENDPOINT`) or Sarvam AI (`SARVAM_API_KEY`) for cloud Tamil ASR.
- **No push server:** Notifications respect quiet hours via in-app reminders, iCalendar `VALARM`s, and user-initiated WhatsApp/SMS click-to-chat links.
- **Single-node SQLite:** Designed for apartment complexes, streets, and small communities (tens to low thousands of members) running in one container.
- **Single-process rate limiting:** In-memory sliding window resets on container restart.
- **Not legal advice / not insurance:** Always consult qualified counsel for formal DPDP compliance obligations or community disputes.
