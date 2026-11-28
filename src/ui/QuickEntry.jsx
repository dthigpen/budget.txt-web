import { useMemo, useRef, useState } from "preact/hooks";
import {
  QUICK_ENTRY_HINT,
  parseQuickEntry,
  suggestEnvelopes,
} from "../quickEntry.js";
import { createRecord } from "../budgetTxt.js";
import { formatMoney } from "../money.js";
import {
  addRecord,
  announce,
  currentModel,
  dialog,
  documentOperationLabel,
  envelopeAliases,
  envelopeNames,
  settings,
} from "../store.js";
import { EnvelopeChip } from "./bits.jsx";

const EXAMPLES = ["groceries 42.18", "groceries +500", "groceries dining 50"];

export function QuickEntry() {
  const inputRef = useRef(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const model = currentModel.value;
  const names = envelopeNames.value;
  const { precision, fileCurrency } = model;

  const parsed = useMemo(
    () =>
      parseQuickEntry(text, {
        envelopes: names,
        aliases: envelopeAliases.value,
        today: model.today,
        precision,
        currency: fileCurrency,
        defaultAccount: settings.value.defaultAccount,
      }),
    [text, names, model.today, precision, fileCurrency],
  );

  const lastToken = text.trim().split(/\s+/).at(-1) ?? "";
  const envelopeSuggestions = useMemo(() => {
    if (!lastToken || /^\d|^[+$]/.test(lastToken)) return [];
    if (names.includes(lastToken)) return [];
    return suggestEnvelopes(lastToken, names, 4);
  }, [lastToken, names]);

  function submit() {
    if (!text.trim()) return;
    if (!model.currencyReady) {
      setError(
        "This file has no usable currency, so amounts cannot be validated. Set one in Files & settings → Budget options.",
      );
      return;
    }
    const result = parseQuickEntry(text, {
      envelopes: names,
      aliases: envelopeAliases.value,
      today: model.today,
      precision,
      currency: fileCurrency,
      defaultAccount: settings.value.defaultAccount,
    });
    if (!result.ok) {
      setError(result.error || "Could not read that entry.");
      return;
    }
    const node = createRecord(result.draft);
    addRecord(
      node,
      documentOperationLabel(result.draft.verb, result.draft.values),
    );
    const amount = formatMoney(
      result.amountMinor,
      precision,
      result.draft.values.currency || fileCurrency,
    );
    const target =
      result.draft.verb === "move"
        ? `${result.draft.values.from} → ${result.draft.values.to}`
        : result.draft.values.envelope;
    const verbLabel =
      result.draft.verb === "spend"
        ? "Spent"
        : result.draft.verb === "allocate"
          ? "Allocated"
          : result.draft.verb === "move"
            ? "Moved"
            : "Deallocated";
    const renamed = result.renamedFrom
      ? ` · ${result.renamedFrom} is now ${result.draft.values.envelope ?? result.draft.values.from}`
      : "";
    announce(
      `${verbLabel} ${amount} ${target ? `· ${target}` : ""}${renamed}`.trim(),
      {
        kind: "success",
        timeout: 5000,
        action: { label: "Undo", type: "undo" },
      },
    );
    setText("");
    setError("");
    inputRef.current?.focus();
  }

  function applySuggestion(name) {
    const tokens = text.trim().split(/\s+/);
    tokens[tokens.length - 1] = name;
    setText(`${tokens.join(" ")} `);
    setError("");
    inputRef.current?.focus();
  }

  function completeSuggestion(event) {
    if (event.key !== "Tab" || envelopeSuggestions.length === 0) return;
    event.preventDefault();
    applySuggestion(envelopeSuggestions[0]);
  }

  const preview = parsed.ok ? describe(parsed, precision, fileCurrency) : null;

  return (
    <section class="quick-entry" aria-label="Record a transaction">
      <form
        class="quick-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div class="quick-input-row">
          <label class="visually-hidden" for="quick-entry">
            Quick transaction entry
          </label>
          <input
            id="quick-entry"
            ref={inputRef}
            class="quick-input"
            type="text"
            value={text}
            placeholder="groceries 42.18"
            autocomplete="off"
            spellcheck={false}
            onInput={(event) => {
              setText(event.currentTarget.value);
              setError("");
            }}
            onKeyDown={completeSuggestion}
          />
          <button
            type="submit"
            class="button button-primary"
            disabled={!text.trim()}
          >
            Record
          </button>
          <button
            type="button"
            class="button button-quiet"
            title="Open the full transaction editor"
            onClick={() => {
              const draft = parsed.ok ? parsed.draft : null;
              dialog.value = { type: "transaction", draft };
            }}
          >
            More…
          </button>
        </div>

        {error ? (
          <div class="quick-message quick-error" role="alert">
            <span>{error}</span>
            {parsed.suggestions?.length > 0 ? (
              <span class="suggestion-row">
                {parsed.suggestions.map((name) => (
                  <button
                    key={name}
                    type="button"
                    class="suggestion-chip"
                    onClick={() => {
                      const tokens = text.trim().split(/\s+/);
                      tokens[tokens.length - 1] = name;
                      setText(tokens.join(" "));
                      setError("");
                    }}
                  >
                    {name}
                  </button>
                ))}
              </span>
            ) : null}
          </div>
        ) : (
          <div class="quick-message">
            {!model.currencyReady ? (
              <span class="quick-error">
                No currency declared — set one in Files &amp; settings → Budget
                options before recording amounts.
              </span>
            ) : preview ? (
              <span class="quick-preview">{preview}</span>
            ) : (
              <>
                <span class="quick-hint-label" title={QUICK_ENTRY_HINT}>
                  Try
                </span>
                <span class="suggestion-row">
                  {EXAMPLES.map((example) => (
                    <button
                      key={example}
                      type="button"
                      class="suggestion-chip"
                      title="Use this example"
                      onClick={() => {
                        setText(example);
                        inputRef.current?.focus();
                      }}
                    >
                      {example}
                    </button>
                  ))}
                </span>
              </>
            )}
            {envelopeSuggestions.length > 0 ? (
              <span class="suggestion-row">
                {envelopeSuggestions.map((name) => (
                  <EnvelopeChip
                    key={name}
                    name={name}
                    onClick={() => applySuggestion(name)}
                  />
                ))}
              </span>
            ) : null}
          </div>
        )}
      </form>
    </section>
  );
}

function describe(result, precision, currency) {
  const { verb, values } = result.draft;
  const amount = formatMoney(
    result.amountMinor ?? 0,
    precision,
    values.currency || currency,
  );
  if (verb === "move") {
    return `Move ${amount} from ${values.from} to ${values.to}`;
  }
  const labels = {
    spend: "Spend",
    allocate: "Allocate",
    deallocate: "Deallocate",
  };
  const extras = [
    values.account ? `@${values.account}` : "",
    values.merchant ? `at ${values.merchant}` : "",
    values.note ? `“${values.note}”` : "",
    values.date && values.date !== result.draft.date ? values.date : "",
  ].filter(Boolean);
  return `${labels[verb] ?? verb} ${amount} · ${values.envelope}${
    extras.length ? ` · ${extras.join(" · ")}` : ""
  }`;
}
