# Format notes

This app is the first implementation and real usage of `budget.txt`, so it
doubles as an experiment in what the format needs. Accepted decisions live in
`SPEC.md`; the drafts for what is still unsettled are `extension-periods.md`
(envelope periods, account cycles, display hints) and
`extension-envelope-rename.md` (implemented here, proposed for the core) in the
same repository. This file records only what remains open, and what the app does
about it in the meantime.

## Deliberately deferred (do not implement speculatively)

Comment syntax (`#`), income / "ready to assign", record identifiers (`id=`,
`txn=`), transaction association for split purchases, temporal periods,
recurring allocations and rollover, account definitions, reconciliation and
locked periods, richer refund semantics, currency conversion.

## Open questions this app keeps running into

1. **What a budget means, exactly.** The spec says a budget carries no period and
   that a report must name the window it uses, but not whether the budget is a
   _balance_ the envelope should hold for that window or an _amount of new money_
   to put in. The app takes the first reading for a spending budget (fund the
   window once, so leftovers reduce the gap and spending mid-window does not
   re-fund) and the balance reading for a fund. One sentence in the spec would
   settle it: _a budget is the amount the envelope should have available; tools
   may frame it as spend progress or as a balance to reach, but must not treat it
   as money that has been allocated._
2. **Income and ready-to-assign.** Nothing records money arriving, so
   `Σallocate − Σdeallocate` is net money _assigned_, not money _available to
   assign_. The app shows what is in envelopes; it cannot show what is not yet
   in one. An optional `income` verb (`income 2400 source=paycheck`) would close
   this.
3. **Periods.** `budget=500` has no period, so every report has to choose a
   window; the UI names the window it uses and never claims the budget _is_
   monthly. A budget that accumulates is settled (`accumulates=true`), but
   temporal periods (`period=month|week|…`, reserved), account statement cycles
   and the window arithmetic are still drafted, not implemented, in
   `~/dev/budget.txt/extension-periods.md`.
4. **Record identity.** Line-based merging cannot tell an edit from a
   delete+add, so the conflict resolver groups related lines heuristically.
   Optional `id=`/`txn=` keywords would make both merging and split purchases
   tractable.
5. **UI metadata.** Envelope order, grouping, colour and "this is a fixed cost"
   have nowhere to live except private `!meta` conventions; a proposed
   `envelopes.<name>.*` set (including `kind=fixed|flexible`) is part of the
   period extension draft.
6. **Merchant normalisation.** `merchant=` is free text with no registry, so
   typos fragment reports. Deliberate for now.
