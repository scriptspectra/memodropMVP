# Memodrop

Memodrop turns study material into spaced-repetition flashcards and quizzes that are
delivered straight to the learner's WhatsApp chat. A learner sends a PDF, a YouTube
link, or plain text; the system extracts the content, generates a flashcard set with
matching quiz polls, and drips them out over time at a chosen interval. At the end of
a session the learner gets a branded recap PDF of everything they studied.

All user-facing times and analytics use **Asia/Colombo (UTC+05:30)**.

---

## How it works

### 1. Ingestion
- **PDF** — parsed server-side (`src/lib/ingest/pdf.server.ts`) and cleaned up
  (`pdf-clean.ts`) to strip headers, footers, and page artefacts.
- **YouTube** — transcript pulled and the URL normalised to a canonical
  `youtube:<VIDEO_ID>` form (`src/lib/ingest/youtube.server.ts`), so the same video
  shared in different link formats is recognised as identical content.
- **Text** — used as-is.

Every ingested source is reduced to a **content hash**. That hash is the basis for
deduplication: if a learner sends the same material again, existing sets are reused
instead of re-running generation.

### 2. Generation
`src/lib/session-generator.server.ts` orchestrates the run and
`src/lib/ai/roles.server.ts` holds the prompt roles.

- The learner picks how many flashcards they want; the generator aims for that count.
- Related points are merged into one card even when they span page boundaries — page
  breaks are ignored, meaning is not.
- Quizzes are produced alongside the cards (roughly one quiz per two cards) and sent
  as WhatsApp polls.
- If the source genuinely can't support the requested count, a short shortfall note
  is returned to the learner and the run continues with what fits.
- Each set gets a short two-word **recall name**, which doubles as the keyword to
  restart it later.

### 3. Scheduling and delivery
- A delivery schedule is built from the chosen time gap
  (`buildSchedule`, `src/lib/scheduling/`), with light jitter so messages don't
  arrive on a robotic cadence.
- Before starting, paid plans get a poll showing the estimated span
  (e.g. `10 cards + 5 quizzes will run over ~3h 30m`) with a choice of
  **start now** or **schedule for later**. Natural-language times such as
  "tomorrow 11am" are parsed in Sri Lankan time.
- A cron endpoint (`src/routes/api/public/hooks/deliver-due-items.ts`) fires due
  items via the WhatsApp provider.
- Every sent quiz stores its provider message ID, so a poll vote is graded against
  the exact quiz it belongs to — no matter how many items were sent afterwards, how
  late the answer arrives, or whether the session already ended. Learners can answer
  the same quiz repeatedly and always get the correct reply.

### 4. Conversation engine
`src/lib/bot.server.ts` is the WhatsApp state machine. It handles onboarding,
flashcard-count selection, dedupe offers, recall matching, scheduling prompts, and
the global `PAUSE` / `RESUME` / `CANCEL` commands. Multi-session commands present a
one-time poll of the learner's sessions; a single-session cancel asks for an explicit
yes/no confirmation. Cancelling delivers the recap PDF plus the recall keyword hint.

### 5. Recap PDFs
`src/lib/session-pdf.server.ts` renders a branded PDF (jsPDF) containing every
flashcard and quiz from the session, stored in a private `session-pdfs` bucket. PDFs
are pushed over WhatsApp at session end and downloadable from the learner dashboard
and the admin sessions table.

### 6. Retention
A three-stage purge engine (`src/lib/retention/purge.server.ts`) runs on a cron
endpoint and removes stale sessions, deliveries, and stored files. Default retention
is two months; cached sets stay reusable until they are purged.

---

## Plans, billing, and payments

- Plans define upload limits, allowed time gaps, poll option sets, and scheduling
  access. They are editable from the Superadmin plans screen.
- Checkout runs through Lemon Squeezy. Provider configuration lives in
  `payment_provider_config` and is validated before use.
- **Live Mode Activation** (`Admin → Payments → Activate Live Mode`) is a guarded
  wizard: it validates the API key, store ID, and every product/variant mapping,
  confirms all active plans are mapped, snapshots the current configuration as a
  rollback target, writes an audit log entry, then switches the provider to live.
  A **Return to Test Mode** button restores the snapshot instantly.
- Webhooks land on `/api/public/webhooks/lemon-squeezy` and are signature-verified
  before any subscription state changes.

## Admin surface

- **Overview** — real-data charts (growth, sessions, funnels, revenue, uploads) in
  Asia/Colombo time.
- **Users, Sessions, Messages, Chats** — operational views with per-session PDF access.
- **WhatsApp numbers** — connection state and a session activity log for diagnosing
  `need_scan` / expiry events.
- **Plans, Payments, Billing ops, Retention, FAQs** — configuration screens.

Access is role-gated: roles live in a dedicated `user_roles` table and are checked
server-side through a security-definer function, never from client storage.

---

## Technical overview

| Area | Choice |
| --- | --- |
| Framework | TanStack Start v1 (React 19, SSR) |
| Build | Vite 7 |
| Routing | File-based routes in `src/routes` |
| Styling | Tailwind CSS v4 via `src/styles.css` theme tokens + shadcn/ui |
| Server logic | `createServerFn` RPC in `src/lib/**/*.functions.ts` |
| HTTP endpoints | Server routes under `src/routes/api/public/*` (webhooks, cron) |
| Data / auth / storage | Postgres with row-level security |
| AI | Gateway client in `src/lib/ai/gateway.server.ts` |
| PDFs | jsPDF |
| Charts | Recharts |

Conventions worth knowing:

- `*.functions.ts` files are thin RPC wrappers; runtime helpers live in `*.server.ts`
  modules and never reach the client bundle.
- Server-only environment variables are read inside handlers; browser config uses
  `VITE_*`.
- Public endpoints under `/api/public/*` bypass site auth by design and therefore
  verify their caller (signature, secret, or cron token) inside the handler.
- Row-level security policies plus explicit grants gate every table.

## Local development

```bash
bun install
bun run dev        # http://localhost:8080
bun run lint
bunx vitest run
bun run build
```

Directory map:

```text
src/
  routes/            file-based pages + API endpoints
  components/        UI (landing, site, dashboard, admin, ui primitives)
  lib/
    ai/              prompt roles + gateway
    ingest/          pdf + youtube extraction
    scheduling/      time-gap math, jitter, natural-language dates
    billing/ payments/  plan access, provider config, live-mode wizard
    retention/       purge engine
    bot.server.ts    WhatsApp conversation state machine
  integrations/      generated backend clients
```
