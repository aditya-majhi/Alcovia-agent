# Alcovia AI Assistant Tool Layer

Node.js/TypeScript/Express service implementing the eight authorized assistant tools from `ASSIGNMENT.md`.

## Run

Prerequisite: Node.js 22.14+ and npm.

```sh
npm ci && npm start
```

Tests use isolated temporary logs. The service listens on `http://localhost:3000`.

```sh
npm test
npm run typecheck
```

Routes are `GET /tools`, `POST /tools/:tool_name`, and `POST /reset`. Requests use the assignment envelope. `GET /tools` is the registry-driven discovery/schema contract.

## Decisions and data findings

Source JSON files are immutable. State is held in memory and successful actions append to root `actions_log.jsonl`; reschedules replay on startup. `/reset` removes the log and reloads source state. Duplicate identical session `S057` records are deduplicated. Progress includes both `YYYY-MM-DD` and `DD/MM/YYYY`, and `L010` stores `st003`; progress lookup resolves that reference case-insensitively. Student `ST011` has leading whitespace in its name. The latest applicable FAQs supersede older refund and rescheduling answers. Roadmaps remain dated snapshots even when later progress disagrees.

F017 requires 12 hours' notice for both times and permits three successful moves per student across callers per IST **action month**. F016 excludes Dec 30 through Jan 3 inclusive. Student and mentor bookings may touch but cannot overlap. Existing exceptions remain visible for verification. Past scheduled sessions count as history and cancelled sessions never count as upcoming.

The application clock is always `data/meta.json`, never the machine clock. The upstream app authenticates callers. Relationships must be reciprocal for parents/coaches. Responses use explicit allowlists: phone numbers, emails, internal notes, private records, and internal FAQs for teens/parents are never returned. Paused students may view history and submit support actions, but cannot view upcoming sessions or reschedule.

FAQ retrieval is deterministic lexical matching with audience filtering, freshness handling, category/synonym signals, and a relevance threshold; it does not execute actions. The error contract intentionally uses only the four assignment codes and HTTP 200 for expected domain refusals. The service is single-process and uses a JSONL action log rather than an external database; concurrent multi-process writers are outside scope. Keep the log private and reset local-only. Malformed bodies and server errors use HTTP 400 and 500 with a generic invalid_request envelope.
