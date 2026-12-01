import { FORMAT_VERSION } from "../budgetTxt.js";
import { dialog } from "../store.js";
import { Modal } from "./bits.jsx";

/** What the app does, the rules it enforces, and where the data lives. */
export function HelpDialog() {
  return (
    <Modal
      title="How this works"
      subtitle="A plain-text budget with a UI on top"
      wide
      onClose={() => (dialog.value = null)}
      footer={
        <>
          <span class="footer-spacer" />
          <button
            type="button"
            class="button button-primary"
            onClick={() => (dialog.value = null)}
          >
            Close
          </button>
        </>
      }
    >
      <div class="help">
        <section>
          <h3>The file is the budget</h3>
          <p>
            Everything you see is derived from one text file. Money verbs are
            subject-first and the amount comes last, so a spend reads{" "}
            <code>2026-09-03 spend groceries 42.18 account=visa</code>. Money
            enters the budget with <code>allocate</code>, waits in an{" "}
            <em>unassigned pool</em>, and reaches an envelope with{" "}
            <code>assign</code>. Envelopes hold an <em>available balance</em>{" "}
            (money assigned and not yet spent) and a <em>budget</em> (the plan).
            Neither changes the other.
          </p>
        </section>

        <section>
          <h3>Recording without the mouse</h3>
          <p>
            The bar at the top takes either word order and writes the canonical
            one:
          </p>
          <pre>
            <code>{`groceries 42.18            spend 42.18 from groceries
42.18 groceries            the same record
dining 12.50 @visa lunch   account and note
groceries +500             allocate 500
groceries dining 50        move 50 between envelopes
deallocate travel 20       take money out of the budget`}</code>
          </pre>
          <p>
            Envelope names match case-insensitively and by prefix. Nothing is
            ever created implicitly: an unknown envelope is an error with
            suggestions, because the format forbids events from creating
            envelopes.
          </p>
        </section>

        <section>
          <h3>Rules this app enforces</h3>
          <ul>
            <li>
              <strong>One currency per file.</strong> Declared with{" "}
              <code>!options currency=…</code>. Without it, amounts cannot be
              validated: figures are still shown using the file's own decimal
              scale, and recording is blocked until you set one.
            </li>
            <li>
              <strong>Exact decimals.</strong> Amounts are{" "}
              <code>[0-9]+(\.[0-9]+)?</code> at the currency's precision; more
              decimals are rejected rather than rounded. Only a{" "}
              <code>balance</code> assertion may be negative.
            </li>
            <li>
              <strong>Nothing is dropped.</strong> A verb this app does not know
              is kept byte-for-byte and never evaluated. Because balances are
              cumulative, every figure from that record's date onward is marked{" "}
              <em>incomplete</em> instead of being presented as authoritative.
            </li>
            <li>
              <strong>The pool is real money, and never negative.</strong>{" "}
              <code>allocate</code> brings money into the budget,{" "}
              <code>assign</code> gives it a purpose, <code>unassign</code>{" "}
              returns it to the pool, and <code>deallocate</code> takes it out
              of the budget again. Assigning or deallocating more than the pool
              holds is rejected, and a move or unassignment may not overdraw its
              source — but spending still may, because overspending is a fact
              worth recording. The pool does not have to reach zero.
            </li>
            <li>
              <strong>No period is invented.</strong> The file records when an
              envelope was opened and closed, what moved, and a budget amount —
              nothing says whether that amount is monthly, yearly or a one-off.
              The app compares spending against budgets in whichever window you
              pick and names that window, rather than calling the budget
              "monthly". One thing the file <em>can</em> say is that a budget is
              a fund: <code>accumulates=true</code> means money builds up rather
              than being spent down, so the app compares the available balance
              against it instead of a window's spending. Other period vocabulary
              (<code>period=week</code> and friends) is preserved, reported as
              not applied, and never affects the money.
            </li>
            <li>
              <strong>Clearing is a record.</strong> Removing a budget or a note
              writes <code>budget=none</code> / <code>note=none</code>, so the
              history shows when it stopped applying. A quoted{" "}
              <code>"none"</code> is literal text.
            </li>
            <li>
              <strong>Closing needs a zero balance.</strong> Move or deallocate
              the remainder first; the app offers to write the deallocation for
              you.
            </li>
          </ul>
        </section>

        <section>
          <h3>Where the data lives</h3>
          <p>
            Local files live in this browser only — export a copy from{" "}
            <strong>Files &amp; settings</strong> before clearing site data.
            With a Plain File Server configured, writes are conditional on the
            server's ETags: if the file changed elsewhere, no copy is
            overwritten and you get a review dialog instead.
          </p>
        </section>

        <section>
          <h3>Keyboard</h3>
          <ul class="help-keys">
            <li>
              <kbd>/</kbd> focus quick entry
            </li>
            <li>
              <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> switch views
            </li>
            <li>
              <kbd>u</kbd> undo the last change
            </li>
            <li>
              <kbd>Esc</kbd> close a dialog
            </li>
            <li>
              <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>S</kbd> save in the file
              editor
            </li>
            <li>
              <kbd>?</kbd> this help
            </li>
          </ul>
        </section>

        <section>
          <h3>Reference</h3>
          <p class="muted">
            The format specification lives at{" "}
            <a
              href="https://github.com/dthigpen/budget.txt/blob/main/SPEC.md"
              target="_blank"
              rel="noreferrer"
            >
              github.com/dthigpen/budget.txt
            </a>
            . This app implements format version <code>{FORMAT_VERSION}</code>,
            which is pre-1.0: a file that declares another version is reported
            as unsupported rather than guessed at. The File view shows the
            document itself, with validation on the side — no feature is locked
            away from the text.
          </p>
        </section>
      </div>
    </Modal>
  );
}
