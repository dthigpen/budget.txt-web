# Budget Web — Design

## Product

A local-first envelope-budget client for the plain-text
[`budget.txt`](https://github.com/dthigpen/budget.txt) format. The file is the
source of truth; the app is a fast, forgiving way to read and update it. Files
stay portable: open them in an editor, diff them in Git, or point another
budget.txt tool at them. Remote storage is optional and is only a file
transport.

The app inherits the architecture of the sibling `todo.txt-web` project — Preact
and signals, Vite, browser storage, plain-file-server sync with ETags and
conflict review — but the product is budgeting, not task management.

## Goals

- Opening the app answers "how much is in each envelope?" in one screen.
- Recording a spend takes one line and no mouse.
- Envelopes carry two independent numbers: an **available balance** (money
  assigned and not yet spent) and a **budget target** (the monthly plan). Never
  conflate them, in the model or in the UI.
- Every mutation is a small, explainable line edit. Nothing is rewritten that
  the user did not touch, so hand-written formatting, unknown keywords, comments
  and unsupported verbs survive.
- The model is derived, never stored: balances, month totals and assertions are
  recomputed from the dated record stream.
- When something is wrong with the file, say exactly which line and why, and
  leave the file alone.

## User experience

### Envelopes (home)

- Summary band: total available, spent this month against total targets,
  allocated this month, and coverage (overspent envelopes, or budgeted/total).
- Month switcher; the report is historical, so closed envelopes that were active
  in the month still show their flows.
- One card per active envelope, in definition order: available balance, target,
  spent-vs-target bar, remaining. Negative balances are marked clearly.
- Closed envelopes collapse into a section at the bottom.
- Two entry points that are deliberately different: **New envelope** (a
  definition) and **Add money** (an allocation). The format keeps these separate
  and the UI must too, or users learn that budgets create money.

### Quick entry

The primary interaction: one input, parsed leniently.

- `amount envelope` is a spend; `+amount envelope` allocates; `move`, `allocate`,
  `deallocate`, `spend` may lead; a leading date back-dates.
- `@account` and `key=value` set keyword arguments; trailing bare words become
  the note. Unknown keywords are preserved as they were typed.
- Envelope resolution: exact, case-insensitive, unique prefix, or multi-word
  (`dining out` → `dining-out`). Failure shows suggestions, never a silent
  creation.
- A live preview shows the sentence you are about to record; the button is
  disabled while the entry is unreadable.
- `More…` opens the full editor pre-filled from the same parse.

### Transaction editor

- Structured fields plus the raw line, both editable. The structured form
  rewrites the line; the raw form parses it back, and refuses to save a line that
  does not parse.
- Amounts are validated against the currency's precision and rendered as exact
  minor units (no floating point).
- Unknown keyword arguments are listed as chips and preserved unless explicitly
  removed.
- Deleting is inline, confirmed, and undoable.

### Envelope detail

- Available balance, month spend against target, a day-by-day balance line,
  month flows (allocated / moved in / moved out / deallocated), the definition
  history with dates, and the recent records.
- Actions: add money, record spending, move money, edit the envelope (budget,
  note), close the envelope.

### Closing envelopes

The format requires a zero balance at close. Closing therefore offers to
`deallocate` the remainder, explains the two-line result, and explains that a
later definition starts a new lifetime without inherited properties. A negative
envelope cannot be closed until it is covered — matching the spec.

### Activity

- Newest first, grouped by day with a net-change total per day (moves are
  internal and excluded from the day's net).
- Filters for period (all months with records), envelope, account; free-text
  search over envelope, merchant, note and account.
- Row amounts are signed by direction; moves show the amount without a sign.
- Edit in place or delete with undo. Month totals at the foot of the list.

### File view

- The document as text, monospace, editable, with `Ctrl/Cmd+S`, revert, and an
  explicit "Sort by date" action (sorting never happens implicitly).
- Validation panel: every syntax and semantic problem, clickable to select the
  offending line, plus a per-envelope status list.
- This screen is the guarantee that the format is not held hostage by the UI.

### Files & settings

- Local files: create, rename, delete, import, export. Each is an independent
  document; the per-file state (queue, ETags, history) is keyed by logical name.
- Server: base URL, login, readable-file tree with search, open-or-create a
  path, and an explanation of browser-side failure modes (mixed content, CORS,
  self-signed certificates, missing `ETag` exposure).
- Budget options: currency (writes `!options currency=…`), the default account
  used by quick entry, and the example budget.

## Format behavior

Implemented from the specification:

- `!options` (`version`, `currency`, `strict-keys`, repeated `allow`) and
  `!meta` are file-level; they apply regardless of position. Conflicting
  versions/currencies and unknown options are errors.
- Verbs: `allocate`, `spend`, `move`, `deallocate`, `envelope`, `close`,
  `balance`, `note`, `meta`.
- Positional arguments precede keyword arguments; keyword arguments without a
  schema entry are preserved (and are errors when `strict-keys=true` unless
  declared with `allow`).
- Quoting: `"…"` groups whitespace; `\"` and `\\` escape inside quotes. Values
  are only quoted on write when the grammar requires it.
- Money: plain decimals parsed to integer minor units; negative amounts are
  rejected everywhere except `balance`; precision comes from the currency
  (ISO zero-decimal and three-decimal sets, otherwise two); a value with more
  decimals than the currency allows is an error, never rounded.
- Envelopes have lifetimes. A `close` ends one; a later definition starts a new
  one with no inherited properties; definitions inherit unspecified properties
  within a lifetime; conflicting same-date definitions are errors.
- Events must resolve to a lifetime that is active on their date. A close dated
  `D` is effective for all of `D`, so same-date events still apply, and the
  balance must be zero at the end of `D`.
- Same-date order never changes meaning: all of a day's events apply before the
  day's assertions are checked.
- `balance` assertions are evaluated against the derived balance and reported as
  warnings; they never change state.
- Cross-currency amounts are tracked in separate buckets and flagged, never
  silently combined or converted.
- Unknown verbs and unparseable lines are reported with their line number and
  kept verbatim.

Deliberate extensions (documented leniency on read only):

- `note` accepts unquoted trailing text (`note September budget`), because
  requiring quotes for the one verb that is pure prose is hostile to hand
  editing. Written lines are canonical and spec-valid.
- `meta` values containing `=` must be quoted; the parser reports the ambiguity
  rather than guessing.

Known gaps, with proposals in `FORMAT-NOTES.md`: income/unassigned money,
monthly budget periods, renaming envelopes, transaction identifiers, account
definitions, comments, and canonical writer output.

## Technical approach

- **Preact + signals.** One module-level store (`src/store.js`) holds documents,
  the current file, settings, the sync queue and dialogs; views are pure
  functions of it. No router: three views and a dialog slot.
- **Pure format layer.** `budgetTxt.js` (tokenizer, line parser, serializer,
  schema), `money.js` (exact decimal minor units), `dates.js`, `docText.js`
  (line-level text edits), `quickEntry.js` (lenient input parser).
- **Pure evaluator.** `model.js` builds lifetimes, resolves definitions
  historically, derives balances, applies assertions, and produces month
  reports. No I/O, fully unit-tested.
- **Storage.** `localStorage` for documents and auxiliary state; async
  `localStorage` is not available, so writes are synchronous and failures
  surface as a banner. Documents are addressed by logical key
  (`local:<name>` / `server:<base>:<path>`).
- **Remote.** `server.js` is a thin Plain File Server client
  (`/v1/login`, `/v1/files`, conditional `GET`, `If-Match` `PUT`).
  `syncQueue.js` holds the reconciliation rules, `conflictMerge.js` the
  three-way line merge, `lineHistory.js` the operation grouping.
- **Service worker.** Caches the static shell only, never documents or API
  responses. Relative asset paths (`base: "./"`) keep it deployable under a
  subpath.
- **Tests.** Node's built-in runner; pure modules only, colocated as
  `*.test.js`. End-to-end flows were additionally verified against headless
  Chromium and a mock Plain File Server during development.
- **Tooling.** ESLint (flat config), Prettier, a GitHub Actions workflow that
  lints, tests, builds, and verifies the Pages artifact.

## Non-goals (for now)

Bank imports, multi-user collaboration, income/source tracking, reports beyond
monthly flows and account totals, envelope renaming, and any feature that
requires keeping state outside the text file.
