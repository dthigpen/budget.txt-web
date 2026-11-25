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
- **One-line entry.** `42.18 groceries @visa` becomes
  `2026-09-03 spend 42.18 groceries account=visa`.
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

| Screen               | What it is for                                                                                                                                                                                     |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Envelopes**        | The home screen: totals for the month, then one card per envelope with its available balance, its target, and how much of it is used. Click a card for history, a trend line, and its definitions. |
| **Quick entry**      | A single bar under the totals. Type an amount and an envelope; add `@account`, `key=value`, or trailing words as a note. Tab completes envelope names.                                             |
| **Activity**         | Everything that moved money, newest first, grouped by day, with envelope/account/period filters and search. Click a row to edit it; delete with undo.                                              |
| **File**             | The raw text, with validation on the side. Click an issue to jump to its line. This is the honest escape hatch: no feature is locked away from the file.                                           |
| **Files & settings** | Local files (create, rename, delete, import, export), server connection, currency, default account.                                                                                                |

### Quick entry syntax

```text
42.18 groceries                     spend 42.18 from groceries
12.50 dining @visa lunch            …with account=visa note="lunch"
+500 groceries                      allocate 500 to groceries
move 50 groceries dining            move money between envelopes
deallocate 20 travel                take money out of the budget
2026-08-31 9.00 coffee              back-date a record
spend 12.50 dining merchant="Corner Cafe" note="lunch"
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
- `Ctrl/Cmd+S` save in the raw editor

## How the data is stored

- Documents live in `localStorage` under `budget-txt-web.documents`, keyed by
  `local:<name>.txt` or `server:<base>:<path>`.
- Edits are line-level and recorded in a small per-file line history used by the
  conflict resolver.
- Remote writes are queued durably (`budget-txt-web.pending-sync`) and retried;
  a `412` from the server becomes a resolvable conflict, never a silent
  overwrite.
- The service worker caches only the static app shell. Budget text is never
  cached in it.

## Screenshots

Run `npm run dev` and open it — the screenshots in this repository are a
byproduct of the smoke tests, not a spec.

## Known limits

- Envelopes cannot be renamed by the app. The format identifies envelopes by
  name, so renaming means rewriting history; see `FORMAT-NOTES.md`.
- There is no notion of income or "money not yet assigned"; see
  `FORMAT-NOTES.md` for the proposal.
- No reports beyond the current month, activity filters, and account totals.
- `budget.txt` arguments are intentionally strict; files that violate the spec
  are reported, not silently repaired.

## See also

- `DESIGN.md` — product and technical design.
- `FORMAT-NOTES.md` — what building a real UI revealed about the format, with
  concrete proposals.
- [budget.txt specification](https://github.com/dthigpen/budget.txt/blob/main/SPEC.md)
