# budget.txt: notes from building a real client

This app is the first implementation and real usage of the format, so this file
records what the specification got right, where it was ambiguous while writing a
parser and evaluator, and which gaps a UI hits immediately. Each item says what
the spec currently says, what this app does, and what I would change.

Section references are to `SPEC.md` in the budget.txt repository.

---

## 1. Small fixes that are worth doing before 1.0

### 1.1 `balance` reverses the argument order

Every money verb is `AMOUNT` first:

```text
allocate    AMOUNT ENVELOPE
spend       AMOUNT ENVELOPE
deallocate  AMOUNT ENVELOPE
move        AMOUNT FROM TO
```

but `balance` is:

```text
balance ENVELOPE AMOUNT
```

That is the one verb a hand-editor will get wrong, and it is also the only verb
that takes a negative amount (`balance entertainment -50`), so
`balance -50 entertainment` reads plausibly but is invalid.

**Recommend:** `balance AMOUNT ENVELOPE`, matching the rest. If a historical
assertion needs to read as prose, that belongs in a report, not the syntax.

### 1.2 `close envelope NAME` has a redundant literal

`close` is the only verb with a literal positional. It exists so a later
`close account …` can join it without inventing new syntax, which is reasonable,
but it makes the line read as a noun phrase and shadows the `envelope` verb.

**Recommend:** either document that decision explicitly (and use the same shape
for future entity types, e.g. `open envelope NAME`), or use `close NAME` and add
entity-typed closing only when a second entity type exists.

### 1.3 `note` requires quoting, unlike everything else

`note` is "the" human verb, yet multi-word text needs quotes:

```text
2026-09-10 note "Stocked up for the month"
2026-09-10 note Stocked up for the month      # invalid: 6 positionals
```

Every other optional free-text value (`merchant=`, `note=`) is quoted only when
needed. That asymmetry turns the most human line in the file into the one that
breaks when typed by hand.

**Recommend:** `note` takes the rest of the line as its text (quotes optional,
still stripped). None of the format's guarantees depend on splitting it.

**This app:** accepts unquoted note text on read and writes the quoted form.
Files we write validate under the current spec; files we read are more permissive
than the spec. That divergence is exactly the kind of thing an implementer should
not have to invent.

### 1.4 `meta` values can collide with keyword syntax

```text
2026-01-01 meta ui.rule a=b
```

is parsed as positional `ui.rule` plus keyword `a=b` under the "positional
arguments precede keywords" rule, so `VALUE` cannot contain `=` without quoting.
The spec does not say so.

**Recommend:** state it, or let `meta`'s value run to end of line as with `note`.
Either is fine; silence is not.

### 1.5 There is no canonical serialization

Nothing in the spec says how a tool should quote, separate, order, or normalize
tokens it _does_ understand, nor whether trailing zeros in amounts are
normalized (`42.5` vs `42.50`). Two tools will therefore produce different bytes
for the same record, and every round-trip through a different tool is diff noise.

**Recommend:** specify a _writer_ profile alongside the reader grammar:

- one space between tokens; no alignment;
- quote a value only if it contains whitespace, `"`, `=`, `\`, or starts with
  `!`/`#`; escape `"` and `\` inside quotes;
- amounts written with the currency's exact precision (`42.50`, not `42.5`);
- keyword order preserved from the source when editing, appended when adding;
- one trailing newline; no trailing blank lines;
- `!` declarations first, then records (order of records not significant);
- never re-emit a line that was not edited.

**This app:** follows exactly that, at the line level: parsed tokens keep their
original text, so untouched lines are byte-identical. That single rule is what
makes "the tool preserves what it does not understand" true in practice rather
than aspirational.

### 1.6 Unknown verbs invalidate the whole file

> Unknown verbs remain invalid.

Unknown _keywords_ are preserved and tolerated, but a newer file that uses a
newer verb is invalid to an older tool — even though that tool could still read
every line it does understand. This is the biggest forward-compatibility risk in
the format, and it will bite the first time a v1.1 adds a verb.

**Recommend:** distinguish _invalid_ from _unsupported_. A tool must report an
unknown verb at its line, must not drop the line when rewriting, and must not
consider the rest of the file unusable. Keep "unknown verbs are not core
semantics" as the rule, but stop making them a fatal parse error.

**This app:** treats such lines as `unsupported`: reported as an error at that
line, excluded from evaluation, preserved verbatim. Reports keep working.

### 1.7 No comments

The spec notes this deliberately. For a human-first, Git-versioned file,
sectioning matters:

```text
# October 2026
```

The absence pushes people toward `note` records, which are dated events and have
different semantics — a header comment is not an event.

**Recommend:** `#` as a comment introducer, ignored by parsers, preserved by
writers, explicitly not equal to `note`.

### 1.8 Money grammar and precision need to be normative

Currently undefined: `1.`, `.5`, `+1`, `1,000`, exponent forms, leading zeros,
and whether a writer must normalize `42.500`. Currency precision is described but
there is no normative list, no `precision` option, and no rule for a currency the
tool does not know.

**Recommend:** a strict `[0-9]+(\.[0-9]+)?` grammar with no sign for ordinary
verbs; reject more decimals than the currency's precision rather than rounding;
add `!options precision=N` as an explicit override for tools/files with no
currency table.

**This app:** parses `42`, `42.5`, `.5`, `42.50`; rejects separators, exponents,
`+`, and over-precise values with an error at the line; writes exact precision.
Unknown currency codes fall back to two decimals.

### 1.9 Same-day close + redefine is undefined

> Two definitions for the same entity on the same date must not provide
> conflicting values … Physical line order must not determine which definition
> takes effect.

The rules cover two definitions on one date, but not a `close` and a new
`envelope` definition on the same date: both could legitimately apply, and which
lifetime a same-day event belongs to becomes order-dependent.

**Recommend:** require a close and a subsequent redefinition to fall on different
dates, and state that a close dated `D` is effective for all of `D` (so
same-date events still apply and the zero-balance requirement is checked at the
end of `D`).

**This app:** implements the end-of-day reading and reports the same-day
boundary as an error.

### 1.10 Properties can be set but never unset

Redefinition inherits unspecified properties, which is elegant, but there is no
way to remove one: `envelope groceries budget=` is an empty amount (invalid), and
omitting `budget` inherits the old value. Clearing a note, or retiring a budget
target, is therefore impossible without closing the envelope.

**Recommend:** define an explicit unset (for example `budget=none`), or state
that properties are forever and closing is the only reset.

### 1.11 Currency on definitions and moves

`envelope` accepts `currency=`, though a budget target in a different currency
than the file is not comparable to anything. `move` accepts `currency=` too, but
moving between two currency buckets is undefined.

**Recommend:** state that `budget` is always in the file currency, and that
`move` requires both envelopes in the same currency (no conversion in core).

**This app:** enforces both.

### 1.12 Version token and absent options

`!options version=1.0` — is `1`, `1.0`, `v1.0` acceptable? What does a file with
no `version` mean? The spec says a file must have "at most one effective format
version", but not what the default is, nor whether duplicate identical
declarations are allowed.

**Recommend:** absent `version` means the newest 1.x grammar; duplicate identical
`!options currency=`/`version=` are harmless; conflicting values are errors.
State the version token's shape (`MAJOR.MINOR`).

**This app:** last identical wins silently, conflicts are errors, absent means
1.0-era grammar.

### 1.13 Nits

- "Events" and "records" are used interchangeably; definitions are records but not
  events. Pick one term per concept.
- Unicode normalization of names (NFC/NFD) is unspecified; two visually identical
  names can differ byte-wise. Recommend requiring NFC.
- `deallocate`'s prose ("returned outside the budgeting model") reads as a
  withdrawal, but the spec's own example note says "Moved leftover to external
  savings", which sounds like `move`. The verb is really _unassign_; consider
  naming or prose that makes the mirror of `allocate` obvious.
- `merchant` vs `note` overlap; define which one reports group by, or say
  explicitly that it is a reporting choice.
- Zero amounts are valid and meaningless. Fine, but say tools may drop them.

---

## 2. Gaps a real UI hits immediately

These need product decisions, not just wording.

### 2.1 There is no income, therefore no "ready to assign"

The single most common session is: _I got paid $2,400, what do I put where?_ The
format can express the result (N `allocate` lines) but not the input:
`Σallocate − Σdeallocate` is net money _assigned_, not money _available to
assign_, and nothing records that income existed.

**Options:**

1. Add an optional core verb, e.g. `income 2400 source=paycheck account=checking`,
   making ready-to-assign `Σincome − Σallocate + Σdeallocate`. Simple, additive,
   and it makes "how much did I earn / where did it come from" possible at all.
2. Do nothing and keep the app's "new month" flow as a bulk allocation helper.
3. Reserve a magic envelope name (`unassigned`) — cheap, but magic names in a
   human format age badly.

I would take (1). Without it, the app can show what is _in_ envelopes
(implemented: "Available") but never what is _not yet_ in one.

### 2.2 Budget targets have no period

`envelope groceries budget=500` means "500" — per month, per week, per year, or
one-off? Every report in this app assumes a month and says so, because a card
that shows "spent 63.42 of 500" is only meaningful per month. The spec is
silent, and it lists monthly resets as deliberately out of scope.

**Recommend:** keep reset/rollover out of core, but let the target carry a
period: `envelope groceries budget=500 period=month`, defaulting to `month` for
backwards compatibility. Then a report can say what it is comparing over, and a
tool can warn when it is guessing.

### 2.3 Envelopes cannot be renamed — the worst practical gap

Names are identity. Renaming means either

- editing every historical line (destroying the "history is a record" property,
  and any Git diff becomes unreadable), or
- `close` + a new definition, which requires a zero balance, resets inherited
  properties, and splits the envelope's history into two unrelated lifetimes.

A household budget renames categories constantly (`car` → `car-repairs`,
`misc` → `household`).

**Recommend:** a dated rename that preserves identity, e.g.

```text
2026-09-01 rename envelope car car-repairs
```

with reports treating the rename chain as one envelope, or an
`envelope car-repairs alias=car` definition whose balance continues.

**This app:** does not support renaming; doing it by hand in the File view is
possible but breaks history continuity.

### 2.4 Records have no identity

No ids means:

- an edit is indistinguishable from a delete plus an add, so a line-based
  three-way merge shows edited records as two unrelated lines (this app
  compensates with per-file operation history and grouping, which is a
  heuristic);
- split purchases ("Not yet specified: transaction association") cannot be tied
  together;
- an external tool cannot say "this is the same record, corrected".

**Recommend:** an optional core keyword convention that every tool must
preserve, e.g. `id=01J8Z…` (ULID) written on creation, plus `txn=` for grouping
split lines or a refund with its original spend. Optional keywords are already
preserved by every compliant tool, so this is additive and cheap.

### 2.5 Payment accounts have no definitions

`account=mastercard` is a free string. A typo silently creates a second account
in every report, and a UI cannot offer a picker or an icon without guessing.
The spec already hints at `!meta accounts.mastercard.icon=…`, which suggests an
intended namespace without defining it.

**Recommend:** either a small `account NAME …` definition verb, or a documented
`accounts.*` `!meta` convention that tools may use for display metadata while
`account=` stays free-form (and validation stays opt-in).

**This app:** suggests accounts from history in the editor and reports groups
by exact string, with no validation.

### 2.6 Deleting is the only way to un-record something

Files are editable, so mistakes are removed. In a shared or versioned file, an
explicit `void` (or `corrects=ID`) would preserve the audit trail: "this was
entered in error" is itself a budgeting fact, and it is exactly what you want to
see when you audit a month.

### 2.7 No convention for UI metadata

Order, grouping, colour, icons, and "this envelope is a fixed cost" all need
somewhere to live. Today they can only be `!meta` keys whose meaning nothing
agrees on. `!meta ui.theme="dark"` and `accounts.mastercard.icon="credit-card"`
in the examples imply that a small conventions document is expected.

**Recommend:** publish one: `!meta ui.*` (global display), `!meta
envelopes.<name>.*` (per-envelope display hints: `group`, `order`, `icon`,
`color`, `kind=fixed|flexible`). Nothing in core interprets them; every tool
preserves them; UIs stop inventing their own.

**This app:** derives colours from the envelope name hash and uses definition
order, deliberately not inventing private metadata.

### 2.8 Reporting has no notion of a closed month

Reports are pure functions of history, so a past month's figures can change when
someone back-enters a record. That is right for a ledger, but budgeting practice
also wants "September is done". A `!meta period.2026-09.locked=true` convention,
or a dated `reconcile` record, would let tools warn instead of silently
rewriting the past.

---

## 3. What worked well

Worth keeping exactly as designed:

- **Events plus dated definitions, with historical interpretation.** The
  redefinition-inherits-unspecified rule is the feature that makes this format
  pleasant to maintain: change one number, keep the rest.
- **Balances derived, never stored.** No reconciliation drift, and the file can
  be edited by hand safely.
- **Target separate from available.** It is the distinction most budget apps get
  wrong; the format gets it right.
- **Negatives allowed.** Overspending is data, not an error. Matching that in the
  UI is trivial and honest.
- **Same-day order is meaningless.** It removes an entire class of parser bugs
  and makes hand editing safe.
- **"Preserve what you do not understand."** Combined with permissive keywords,
  it allows extensions without breaking anything.
- **Lifetimes with a zero-balance close.** Slightly awkward to write by hand,
  but it forces the money question ("where did the remainder go?") instead of
  silently stranding funds.
- **Plain UTF-8, no header, no wrapper.** A budget file opened in a text editor
  explains itself, which was the stated design goal and is achieved.

---

## 4. Priority order

1. `balance` argument order (before anyone writes files).
2. Unknown verbs stop invalidating files.
3. Canonical writer rules (kills cross-tool diff noise).
4. `#` comments.
5. `income` + ready-to-assign.
6. Record ids (`id=`, `txn=`).
7. Envelope rename.
8. Budget period.
9. `note` rest-of-line.
10. Account definitions and the `ui.*` / `envelopes.<name>.*` conventions.
