# Budget — a budget.txt web app

A local-first, installable web app for envelope budgeting with the plain-text
[`budget.txt`](https://github.com/dthigpen/budget.txt) format.

Open it, see what is in each envelope, and record a transaction in one line.
The file stays a normal UTF-8 text file you can read, edit, diff, and version
without this app.

## Why

The format is the source of truth. This app is a fast way to look at and update
it, not a database that happens to export text:

- **No account, no server required.** Files live in this browser; import and
  export `.txt` any time.
- **One-line entry.** `groceries 42.18 @visa` becomes
  `2026-09-03 spend groceries 42.18 account=visa`.
- **Nothing is lost.** Lines the app does not understand (unknown verbs,
  extension keywords, odd ordering) are preserved byte-for-byte unless you edit
  that line.
- **Optional shared file.** Point it at a [Plain File
  Server](https://github.com/dthigpen/plain-file-server) to keep the same file on
  several devices. Writes are conditional on ETags, and concurrent edits go
  through a review dialog instead of being overwritten.

## Quick start

Requires Node.js 20.19 or newer.

```sh
npm install
npm run dev
```

Open the printed Vite URL. The app starts with an empty `budget.txt`; press
**Load the example budget** in the empty state to see a working file.

Other scripts: `npm test` (Node's test runner), `npm run lint`,
`npm run build`, `npm run preview`.

To try the optional server sync without deploying anything:

```sh
npm run dev:server   # mock Plain File Server on :8787, login demo / demo
```

## Screens

| Screen               | What it is for                                                                                                                                                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Envelopes**        | The home screen: totals for the shown window, then one card per envelope with its available balance, its budget, and how much of it is used. Click a card for history, a trend line, and its definitions.                                    |
| **Add money**        | The funding ritual: an amount to bring into the budget, then one row per envelope with its budget and what it already holds; "Fill all", "Split evenly", then one `allocate` plus one `assign` per envelope, in a single undoable step.      |
| **Quick entry**      | A single bar under the totals. Type an envelope and an amount (either order works); add `@account`, `key=value`, or trailing words as a note. Tab completes envelope names.                                                                  |
| **Activity**         | Everything that moved money _and_ every standalone note, newest first, grouped by day, with envelope/account/period filters and search. Click a row to edit it; delete with undo. "Add note" records dated prose — the format's `note` verb. |
| **File**             | The raw text, with validation on the side. Click an issue to jump to its line. This is the honest escape hatch: no feature is locked away from the file.                                                                                     |
| **Files & settings** | Local files (create, rename, delete, import, export), server connection, currency, default account.                                                                                                                                          |
| **Help (`?`)**       | What the app does, the format rules it enforces, where the data lives, and the keyboard shortcuts.                                                                                                                                           |

### Quick entry syntax

The file format is subject-first with the amount last, and the app writes exactly
that. Typing is allowed either way round, because "amount then category" is a
common habit:

```text
+2500                            bring 2500 into the budget (allocate)
+2500 note=paycheck              …with a note
groceries +500                   assign 500 from the pool to groceries
groceries 42.18                  spend 42.18 from groceries
42.18 groceries                  the same record, amount-first
dining 12.50 @visa lunch         …with account=visa and note="lunch"
unassign groceries 50            return 50 to the pool
deallocate 250                   take 250 out of the budget
groceries dining 50              move 50 between envelopes
move groceries to dining 50      the same move, spelled out
2026-08-31 coffee 9.00           back-date a record
spend dining 12.50 merchant="Corner Cafe" note="lunch"
```

Envelope names are matched case-insensitively, by unique prefix, and across
multi-word names (`dining out` finds `dining-out`). An unknown envelope is an
error with suggestions — transactions never create envelopes implicitly, because
the format forbids it.

## Keyboard

- `/` focus quick entry
- `1` `2` `3` switch views
- `u` undo the last change
- `Esc` close a dialog
- `?` open the in-app help
- `Ctrl/Cmd+S` save in the raw editor

## Format rules the app enforces

- **Money enters the budget before it reaches an envelope.** `allocate` brings it
  into an **unassigned pool**, `assign` gives it a purpose, `unassign` returns it
  to the pool, and `deallocate` takes it out of the budget again. The pool must
  not go negative: assigning or deallocating more than it holds is rejected, as is
  moving or unassigning more than an envelope holds. Spending is the exception —
  an envelope may be overspent, because that is a fact worth recording. The pool
  does not have to reach zero.
- **No period or envelope type is invented.** The file records when an envelope
  was opened and closed, what moved, and a budget amount — it does not say whether
  that budget is monthly, yearly or a one-off, and it does not say whether an
  envelope is a recurring budget or a fund you build up. The app shows spending in
  whichever window you pick and labels the comparison instead of calling the
  budget "monthly". The one declared exception is
  `accumulates=true`, which marks a budget as a **fund**: money builds up rather
  than being spent down, so the app compares the available balance against it
  instead of a window's spending. `period` (e.g. `period=week`) is reserved for
  the period extension: preserved, reported as not applied, and never able to
  affect the money. See `~/dev/budget.txt/extension-periods.md` for the rest.
- Money verbs are subject-first (`spend groceries 42.18`); amounts follow
  `[0-9]+(\.[0-9]+)?`, with `balance` the only verb that accepts a negative
  value.
- A file has **one currency**, declared with `!options currency=…`. The app knows
  the ISO 4217 decimal precision of every supported code and never guesses: with
  no currency (or an unknown one) it still reads and displays the file, but flags
  every figure and refuses to record new amounts until you pick one.
- **Renaming keeps identity.** Editing an envelope's name writes one definition
  line (`2026-06-01 envelope food formerly=groceries`): the balance, properties
  and history stay with the envelope, nothing is rewritten, and no close is
  needed. Old names still resolve in quick entry (with a note), records keep the
  name they were written with, and using a former name in the file after the
  rename is reported with the rename date.
- `note` takes the rest of the line as literal text; `meta` is exactly `KEY VALUE`
  and takes no keyword arguments.
- An unquoted `none` clears an envelope's `budget` or `note`
  (`2026-11-01 envelope groceries budget=none`); a quoted `"none"` is literal
  text.
- Versions are `MAJOR.MINOR`. A file declaring a different version is still read
  with 0.1 rules, but every derived figure is marked incomplete.
- **Unknown verbs are unsupported, not invalid.** The line is reported, kept
  byte-for-byte and never evaluated; because balances are cumulative, every
  figure from that record's date onward is marked incomplete rather than
  presented as authoritative.
- Records you did not edit are never rewritten, so unknown keywords, unusual
  formatting and unsupported records survive every save.

## How the data is stored

- Documents live in `localStorage` under `budget-txt-web.documents`, keyed by
  `local:<name>.txt` or `server:<base>:<path>`.
- Files the app creates start with `!options version=0.1` and gain the
  declaration if an option is written into a file that lacks it. Because a
  browser-only file is the one place data can vanish silently, the app reminds
  you once to export a local file that has grown real content, and shows a
  persistent banner with an export button if the browser refuses a write.
- Edits are line-level and recorded in a small per-file line history used by the
  conflict resolver.
- Remote writes are queued durably (`budget-txt-web.pending-sync`) and retried;
  a `412` from the server becomes a resolvable conflict, never a silent
  overwrite.
- The service worker caches only the static app shell. Budget text is never
  cached in it.

## Screenshot

![The Envelopes screen: totals for the shown window, one card per envelope with
its available balance and budget, and the quick entry bar above](budget-txt-web.png)

Run `npm run dev` to see the rest: the Activity list with filters and search,
envelope detail with a balance trend, the raw File view with validation, and the
conflict resolver used when a shared file changes underneath you.

## Known limits

- Money is brought in with `allocate` and given a purpose with `assign`; where it
  came from is not recorded, by design. Income and source tracking are deferred
  (see `FORMAT-NOTES.md`).
- No reports beyond the current month, activity filters, and account totals.
- `budget.txt` arguments are intentionally strict; files that violate the spec
  are reported, not silently repaired, and anything the app does not understand
  is preserved rather than dropped.

## See also

- `DESIGN.md` — product and technical design.
- `FORMAT-NOTES.md` — what building a real UI revealed about the format, with
  concrete proposals.
- [budget.txt specification](https://github.com/dthigpen/budget.txt/blob/main/SPEC.md)
