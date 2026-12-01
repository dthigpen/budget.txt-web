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
  assigned and not yet spent) and a **budget** (the plan, which carries no period
  in the file). Never conflate them, in the model or in the UI.
- Every mutation is a small, explainable line edit. Nothing is rewritten that
  the user did not touch, so hand-written formatting, unknown keywords, comments
  and unsupported verbs survive.
- The model is derived, never stored: balances, month totals and assertions are
  recomputed from the dated record stream.
- When something is wrong with the file, say exactly which line and why, and
  leave the file alone.

## User experience

### Envelopes (home)

- Summary band: the unassigned pool, total available (with an overspent count when
  there is one), spend in the shown window against spending budgets, and either
  the funds total or the budget coverage.
- Month switcher; the report is historical, so closed envelopes that were active
  in the month still show their flows.
- One card per active envelope, in definition order: available balance, its budget,
  a progress bar (spending in the window, or funded for a fund) and what is left
  or to go. Negative balances are marked clearly.
- Closed envelopes collapse into a section at the bottom.
- Two entry points that are deliberately different: **New envelope** (a
  definition) and **Add money** (a distribution of allocations). The format keeps
  these separate and the UI must too, or users learn that a budget creates money.
- Envelopes whose figures could be wrong — because an unsupported record may have
  touched them — carry a badge (`incomplete`, or `check` when the record names
  that envelope), and the totals and date label are marked incomplete rather than
  silently trusted.

### The unallocated pool

Money has two steps before it can be spent: `allocate AMOUNT` brings it into an
**unassigned pool**, and `assign ENVELOPE AMOUNT` gives it a purpose. `unassign`
returns assigned money to the pool, and `deallocate AMOUNT` takes money out of the
budget again, mirroring `allocate`. The pool is a budget-level balance, not an
account and not an envelope.

The pool is the answer to "how much is left to assign?" without modelling income:
allocation is deliberately source-agnostic, so the file never has to know where
the money came from. It is not required to be zero, and the app does not nag about
it — it leads the summary band as **Unassigned**, with what was brought in this
window as its detail.

The pool must not go negative: assigning or deallocating more than it holds is
rejected. `move` and `unassign` may not overdraw their source either. Spending is
the one exception — an envelope may be overspent, because that is a fact worth
recording. Rejected records are reported and _not applied_, so a file always
satisfies the budget identity:

```
pool + sum of envelope balances = allocate - deallocate - spend
```

which the model exposes as `identity` and the tests assert.

### Add money

The one recurring task is funding envelopes. Rather than N trips through the
transaction editor, the Envelopes screen's "Add money" opens a distribution sheet:
an amount to bring into the budget, then one row per active envelope showing its
budget, what it already holds, and its available balance, with an amount field per
row and two shortcuts (`Fill all`, `Split evenly`). Saving writes one `allocate`
for the amount and one `assign` per non-zero envelope, all dated the same day and
all in one undoable edit, with the note on the allocation. Filling uses one rule
for both kinds of budget — what the envelope holds, against what it is for — and
the rows show funding progress rather than spending progress, so a full bar reads
as success. Assigning more than the pool will hold is refused before anything is
written.

### Periods and envelope kinds

The format records when an envelope was defined and closed, what money moved, a
budget amount, and whether that budget accumulates. It does not record a _period_
for a spending budget, so a report has to choose a window and say which one it
used. Nothing in the file says a budget is monthly, and the UI never claims it.

A spending budget is judged as _spend_ against it in the window being shown, and a
fund as the _balance_ against it; that framing is the only thing `accumulates`
changes about a budget. A budget is never money: only `assign` puts money into an
envelope, and only `allocate` brings it into the budget.

What the file can say is that a budget is a fund (`accumulates=true`): money builds
up rather than being spent down, so the comparison is against the available balance
instead of a window's spending. That is what makes a sinking fund read "$800.00 of
$2,000.00 · $1,200.00 to go" rather than "$0.00 of $2,000.00". Funds get a funding
bar rather than a spending bar, the summary band reports them separately (`Funds:
$1,005 of $2,900 across 2 funds`) instead of summing unlike budgets into one
window's allowance, and Add money fills a fund from its balance.

Temporary envelopes need no metadata at all: a lifetime (`envelope` … `close
envelope`) already says an envelope existed for a while, and the balance carries
over until it is moved or spent.

Vocabulary, kept deliberately small: **budget** is the amount (`budget=`),
**available** is what is in the envelope now, **spending budget** is one compared
against a window, **fund** is one whose budget accumulates, **unassigned** is the
pool, **allocate** brings money into the budget, **assign** puts it in an
envelope, and **window** is what the tool is looking at. "Target", "goal", "stock" and
"flow" are not format words.

A reserved period (`period=week`) is preserved, reported as a warning in the File
view, and badged on the card — it never makes figures incomplete, because money is
still read exactly; only the comparison would be wrong. Temporal periods, account
cycles and display hints are drafted, not implemented, in
`~/dev/budget.txt/extension-periods.md`.

### Renaming

The name field in the envelope editor is editable for an active envelope. Saving a
changed name writes a single `formerly=` definition — `2026-06-01 envelope food
formerly=groceries` — which re-keys the envelope in place: same lifetime, same
balance, same properties, same history, no close and no zero-balance requirement.
Nothing else in the file is touched, so the rename is one undo step and one added
line in a line-based merge.

The UI then keeps the two things apart that the format keeps apart: **identity**
follows the rename (cards, reports, trends and the budget all use the current
name), while **records** keep the name they were written with, because that is a
fact about the past — an activity row for a February spend still says "Groceries",
with a muted `→ Food` marker. The envelope detail lists the name history, quick
entry resolves a former name to the current one and says so, and using a former
name _in the file_ after the rename date is reported with the date it changed.
The model refuses the cases the design doc calls out: renaming to an active name,
reusing a name that has ever been used, renaming a closed envelope, and renaming
to itself.

### Notes

Standalone `note` records are prose about the budget, so they appear inline in
the Activity stream (distinct dashed rows, no amount, no day total of their own)
where they can be searched, edited and deleted like anything else. The editor is
single-line because the format consumes the rest of the line as the text.

### Quick entry

The primary interaction: one input, parsed leniently.

- The file's order is subject-first (`groceries 42.18`) and that is what gets
  written, but either order is accepted because "amount then category" is a common
  habit. `+amount` assigns when an envelope follows and allocates when nothing
  does; `assign`, `spend`, `move`, `unassign`, `allocate` and `deallocate` may
  lead; a leading date back-dates.
- `@account` and `key=value` set keyword arguments; trailing bare words become
  the note. Unknown keywords are preserved as they were typed.
- Envelope resolution: exact, case-insensitive, unique prefix, multi-word
  (`dining out` → `dining-out`), or a name the envelope used to have — which
  resolves to the current name and says so. Failure shows suggestions, never a
  silent creation.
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

- Available balance; spend in the shown window against the budget, or funded
  against the budget for a fund; a day-by-day balance line; the window's flows
  (allocated / moved in / moved out / deallocated); the name history and
  definitions with dates; and the recent records.
- Actions: add money, record spending, move money, edit the envelope (budget,
  note), close the envelope.

### Currency

The app will not invent a precision. With no `!options currency=…` (or an
unknown code) it reads and displays the file using the file's own decimal scale,
shows a banner explaining that amounts cannot be validated, blocks recording until
a currency is chosen, and offers a picker of every code it knows the ISO 4217
precision for.

### Clearing a budget or a note

Editing an envelope offers "remove the budget" and "clear the note", which
write `budget=none` / `note=none` — an explicit, dated record rather than a
deletion, so the history still shows when a budget stopped applying.

### Closing envelopes

The format requires a zero balance at close. Closing therefore offers to
`unassign` the remainder back to the pool — the money stays in the budget and can
be assigned elsewhere, rather than being pushed out of it — explains the two-line
result, and explains that a later definition starts a new lifetime without
inherited properties. A negative envelope cannot be closed until it is covered —
matching the spec.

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
  offending line, plus a per-envelope status list. Invalid (must fix),
  unsupported (preserved, figures incomplete) and warnings are distinguished, and
  the panel says exactly which figures are affected.
- This screen is the guarantee that the format is not held hostage by the UI.

### Help

A `?` button (and the `?` key) opens a short panel: what the file is, quick-entry
syntax, the rules the app enforces (one currency, exact decimals, unsupported
records making figures incomplete, `none`, zero-balance closing), where the data
lives, and the shortcuts. It exists so the app's strictness is explained rather
than felt as arbitrary.

### Files & settings

- Local files: create, rename, delete, import, export. Each is an independent
  document; the per-file state (queue, ETags, history) is keyed by logical name.
- Files the app creates start with `!options version=1.0`, and writing any option
  adds the version declaration if it is missing, so files this app generates say
  which grammar they are written in. Imported files are never rewritten.
- A browser-only file is the one place where data can be lost without anyone
  noticing, so once a local file holds real content and has never been exported,
  the app says so once (sticky notice, export action, remembered dismissal) and
  a refused write elevates to a persistent banner with an immediate export.
- Server: base URL, login, readable-file tree with search, open-or-create a
  path, and an explanation of browser-side failure modes (mixed content, CORS,
  self-signed certificates, missing `ETag` exposure).
- Budget options: currency (writes `!options currency=…`), the default account
  used by quick entry, and the example budget.

## Format behavior

Implemented from the specification (which was revised alongside this app):

- **Money enters the budget, then reaches an envelope.** `allocate AMOUNT` and
  `deallocate AMOUNT` act on the budget boundary with no envelope; `assign
ENVELOPE AMOUNT` and `unassign ENVELOPE AMOUNT` move money between the pool and
  an envelope; `spend ENVELOPE AMOUNT` and `move FROM TO AMOUNT` act on envelopes
  only. The pool may not go negative, and neither may a move's or unassignment's
  source; spending may overspend. `balance ENVELOPE AMOUNT` and `balance
unassigned AMOUNT` assert either kind of balance. `close envelope NAME` keeps
  its explicit entity type.
- **Same-date records are a set.** Within a date a balance's inflows are applied
  before its outflows are checked, so line order never changes validity and the
  canonical payday record (`allocate` then `assign`, one date) is valid in any
  order.
- **`!options`** (`version`, `currency`, `strict-keys`, repeated `allow`) and
  **`!meta`** are file-level and apply regardless of position. Versions are
  strictly `MAJOR.MINOR`, absent means `1.0`, and a different well-formed
  version is _unsupported_ rather than invalid. Identical duplicate singletons
  are harmless; conflicting ones are errors, never last-wins.
- **One currency per file**, declared with `!options currency=…`. Budgets, money
  verbs and assertions all use it; `currency=` on a money verb must match it and
  on an `envelope` definition is rejected. No conversion, no cross-currency
  buckets.
- **Money** is `[0-9]+(\.[0-9]+)?`, parsed into exact minor units; `balance` is
  the only verb accepting a negative value. Precision comes from an ISO 4217
  table and is never guessed: a missing or unknown currency is reported, the
  file still displays using its own observed decimal scale, and the UI refuses
  to record new amounts until a currency is chosen.
- **`note`** consumes the rest of the line as literal text — never tokenized,
  never quote-processed. **`meta`** is exactly `KEY VALUE`, single token, no
  keyword arguments, with a "quote the value" diagnostic when a value looks like
  a keyword.
- **Envelopes have lifetimes** with inclusive date boundaries: active from the
  start of the definition date through the whole closing date; a close is
  effective at the end of its date; same-date records still apply; the balance
  must be zero at the end of that date; a same-date close and redefinition is
  invalid. Definitions inherit unspecified properties within a lifetime;
  non-conflicting same-date definitions merge; conflicting same-date values are
  errors.
- **A budget can say it accumulates.** `accumulates=true` on a definition marks a
  fund, judged against the available balance; `accumulates=false` turns it off. It
  is a value, not a sentinel-cleared property.
- **Renaming keeps identity.** `formerly=NAME` re-keys the envelope's active
  lifetime in place — same balance, same properties, same history, no close — with
  the old name valid through the rename date and invalid after it. Lookups are
  date-aware, so history is read under the name it had at the time.
- **Clearing** uses the unquoted `none` sentinel on `budget` and `note`; a quoted
  `"none"` is literal text (and invalid as a budget). Clearing stops inheritance,
  whereas omission continues it.
- **Same-date order never changes meaning**: all of a day's events apply before
  the day's assertions are checked.
- **`balance` assertions** are evaluated against derived balances and reported as
  warnings; they never change state.
- **Invalid vs unsupported.** Unknown verbs — and malformed lines that still look
  like dated records — are _unsupported_: reported with their line, preserved
  byte-for-byte, never evaluated. Because balances are cumulative, every figure
  observed on or after the earliest unsupported record's date is marked
  incomplete; figures strictly before it are unaffected. An unsupported version,
  an unresolvable currency, or an unsupported record with no usable date makes
  the whole file's figures incomplete. Assertions and close-balance checks that
  depend on unsupported records are reported as "cannot be verified" rather than
  as passing or failing.
- **Writer profile.** One space between tokens; quote only when required; escape
  `"` and `\\`; amounts at exactly the currency's precision; preserve existing
  keyword order and append new keywords; one trailing newline; declarations
  first, then ascending dates for newly generated files. Records that were not
  edited are never re-emitted.

Deliberately not implemented, to keep the format small: comment syntax, income and
source tracking, record identifiers, temporal periods, account definitions and
reconciliation. See `FORMAT-NOTES.md`.

## Technical approach

- **Preact + signals.** One module-level store (`src/store.js`) holds documents,
  the current file, settings, the sync queue and dialogs; views are pure
  functions of it. No router: three views and a dialog slot.
- **Pure format layer.** `budgetTxt.js` (tokenizer, line parser, serializer,
  verb schemas, sentinel handling), `money.js` (exact decimal minor units and the
  normative currency precision table), `dates.js`, `docText.js` (line-level text
  edits), `envelopeNames.js` (name matching, shared by the model, quick entry and
  the UI), `quickEntry.js` (input parser that accepts either word order and emits
  canonical subject-first values), `allocation.js` (the arithmetic behind Add
  money).
- **Pure evaluator.** `model.js` builds lifetimes, tracks each envelope's name
  history so renames re-key in place, resolves definitions historically, derives
  balances, applies assertions, and produces month reports. No I/O, fully
  unit-tested.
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
- **Tests.** Node's built-in runner, colocated as `*.test.js`: the pure format and
  model layers, plus the store against an injected storage adapter (including the
  refused-write path). End-to-end flows were additionally verified against
  headless Chromium and a mock Plain File Server during development.
- **Tooling.** ESLint (flat config), Prettier, a GitHub Actions workflow that
  lints, tests, builds, and verifies the Pages artifact.

## Non-goals (for now)

Bank imports, multi-user collaboration, income/source tracking, reports beyond
monthly flows and account totals, and any feature that requires keeping state
outside the text file.
