import test from "node:test";
import assert from "node:assert/strict";
import {
  createRecord,
  definitionProperty,
  formatValue,
  isCleared,
  keywordValue,
  parseDocument,
  parseLine,
  positionalValue,
  recordBudget,
  serializeNode,
  setKeyword,
  tokenize,
  unknownKeywords,
} from "./budgetTxt.js";

const record = (line) => parseLine(line, 0);
const errors = (node) => node.issues.filter((i) => i.severity === "error");
const unsupported = (node) =>
  node.issues.filter((i) => i.severity === "unsupported");

test("tokenizes quoted values and escapes", () => {
  const { tokens } = tokenize(
    'spend groceries 42.18 merchant="Bob\'s \\"Market\\""',
  );
  assert.equal(tokens.length, 4);
  assert.equal(tokens[3].value, 'merchant=Bob\'s "Market"');
  assert.equal(tokens[0].start, 0);
  assert.equal(tokenize('note "unterminated').error !== undefined, true);
});

test("money verbs are subject-first", () => {
  const spend = record(
    '2026-09-03 spend groceries 42.18 account=mastercard merchant="Target"',
  );
  assert.equal(spend.kind, "record");
  assert.deepEqual(errors(spend), []);
  assert.equal(positionalValue(spend, "envelope"), "groceries");
  assert.equal(positionalValue(spend, "amount"), "42.18");

  const assign = record("2026-09-01 assign groceries 100.00");
  assert.deepEqual(errors(assign), []);
  assert.equal(positionalValue(assign, "envelope"), "groceries");
  assert.equal(positionalValue(assign, "amount"), "100.00");

  // The budget-boundary verbs take an amount and no envelope.
  const allocate = record("2026-09-01 allocate 2500.00");
  assert.deepEqual(errors(allocate), []);
  assert.equal(positionalValue(allocate, "amount"), "2500.00");
  assert.equal(positionalValue(allocate, "envelope"), "");

  const deallocate = record("2026-09-30 deallocate 250.00");
  assert.deepEqual(errors(deallocate), []);
  assert.equal(positionalValue(deallocate, "amount"), "250.00");

  const move = record("2026-09-08 move groceries entertainment 10.00");
  assert.deepEqual(errors(move), []);
  assert.equal(positionalValue(move, "from"), "groceries");
  assert.equal(positionalValue(move, "to"), "entertainment");
  assert.equal(positionalValue(move, "amount"), "10.00");

  const balance = record("2026-09-30 balance entertainment -50.00");
  assert.deepEqual(errors(balance), []);
  assert.equal(positionalValue(balance, "envelope"), "entertainment");
  assert.equal(positionalValue(balance, "amount"), "-50.00");

  // `unassigned` addresses the pool in an assertion.
  const pool = record("2026-09-30 balance unassigned 550.00");
  assert.deepEqual(errors(pool), []);
  assert.equal(positionalValue(pool, "envelope"), "unassigned");
});

test("the pool word is reserved, and only in assertions", () => {
  assert.deepEqual(errors(record("2026-09-30 balance unassigned 0.00")), []);
  for (const line of [
    "2026-01-01 envelope unassigned",
    "2026-09-01 assign unassigned 100.00",
    "2026-09-01 spend unassigned 10.00",
    "2026-09-01 unassign unassigned 10.00",
    "2026-09-01 move unassigned groceries 10.00",
    "2026-09-30 close envelope unassigned",
  ]) {
    assert.ok(errors(record(line)).length > 0, line);
  }
});

test("the old amount-first order is now invalid", () => {
  const node = record("2026-09-03 spend 42.18 groceries");
  assert.ok(errors(node).length > 0);
  // "42.18" is in the name position, which is a syntax error for a name.
  assert.ok(errors(node).some((entry) => entry.code === "name"));
});

test("amounts follow the strict grammar in records", () => {
  assert.ok(errors(record("2026-09-03 spend groceries .5")).length > 0);
  assert.ok(errors(record("2026-09-03 spend groceries 1.")).length > 0);
  assert.ok(errors(record("2026-09-03 spend groceries +1")).length > 0);
  assert.ok(errors(record("2026-09-03 spend groceries 1,000")).length > 0);
  assert.ok(errors(record("2026-09-03 spend groceries -1")).length > 0);
  // balance is the documented exception.
  assert.deepEqual(errors(record("2026-09-30 balance groceries -1")), []);
});

test("round-trips untouched lines byte-for-byte", () => {
  const lines = [
    "!options version=1.0",
    "!options currency=USD",
    '!meta accounts.mastercard.icon="credit-card"',
    "2026-09-01 envelope groceries budget=500.00",
    "2026-09-01 allocate 2500.00",
    "2026-09-01 assign groceries 500.00",
    "2026-09-30 unassign groceries 25.00",
    "2026-09-30 deallocate 25.00",
    "2026-09-03 spend groceries 42.18 account=mastercard merchant=Target",
    '2026-09-03 spend groceries 42.18 merchant="Whole Foods Market" note="a \\"quote\\""',
    "2026-09-08 move groceries dining 50.00",
    "2026-09-10 note Stocked up  for  the month",
    '2026-09-11 meta accounts.mastercard.cycle "19..20"',
    "2026-09-30 close envelope vacation",
    "2026-09-30 balance entertainment -50.00",
  ];
  for (const line of lines) {
    assert.equal(serializeNode(record(line)), line);
  }
});

test("note text is the literal rest of the line", () => {
  const node = record("2026-09-10 note Stocked up  for  the month");
  assert.equal(positionalValue(node, "text"), "Stocked up  for  the month");
  assert.deepEqual(errors(node), []);
  assert.deepEqual(unsupported(node), []);

  // Quotes are ordinary text and are never stripped or re-added.
  const quoted = record('2026-09-12 note Bought "extra" groceries');
  assert.equal(positionalValue(quoted, "text"), 'Bought "extra" groceries');
  assert.equal(
    serializeNode(quoted),
    '2026-09-12 note Bought "extra" groceries',
  );

  // Keyword-looking text after `note` is text, not an argument.
  const keywordish = record("2026-09-13 note budget=500 is not an argument");
  assert.equal(keywordish.keywords.length, 0);
  assert.equal(
    positionalValue(keywordish, "text"),
    "budget=500 is not an argument",
  );

  assert.ok(
    errors(record("2026-09-13 note")).some(
      (entry) => entry.code === "missing-argument",
    ),
  );
  assert.ok(errors(record("2026-13-45 note hello")).length > 0);
});

test("meta takes exactly one key and one single-token value", () => {
  const plain = record("2026-01-01 meta accounts.mastercard.due 28");
  assert.deepEqual(errors(plain), []);
  assert.equal(positionalValue(plain, "key"), "accounts.mastercard.due");
  assert.equal(positionalValue(plain, "value"), "28");

  const quoted = record('2026-01-01 meta ui.accent "#ff0000"');
  assert.equal(positionalValue(quoted, "value"), "#ff0000");

  const db = record('2026-01-01 meta ui.rule "a=b"');
  assert.deepEqual(errors(db), []);
  assert.equal(positionalValue(db, "value"), "a=b");
});

test("meta rejects workspace-colliding values with a helpful diagnostic", () => {
  const node = record("2026-01-01 meta ui.rule a=b");
  const error = errors(node)[0];
  assert.equal(error.code, "quote-value");
  assert.match(error.message, /quote/i);

  const keywordish = record("2026-01-01 meta ui.rule value note=hello");
  assert.ok(errors(keywordish).some((entry) => entry.code === "no-keywords"));

  // The value must not be a multi-token string either.
  const multi = record("2026-01-01 meta ui.description two words");
  assert.ok(errors(multi).length > 0);
});

test("close keeps its explicit entity type", () => {
  const node = record("2026-09-30 close envelope vacation");
  assert.deepEqual(errors(node), []);
  assert.equal(positionalValue(node, "envelope"), "vacation");
  assert.equal(positionalValue(node, "kind"), "envelope");
  assert.ok(errors(record("2026-09-30 close vacation")).length > 0);
});

test("unknown verbs are unsupported, not invalid", () => {
  const node = record("2026-09-03 reinvest groceries 100.00 fund=emergency");
  assert.equal(node.kind, "unsupported");
  assert.equal(
    serializeNode(node),
    "2026-09-03 reinvest groceries 100.00 fund=emergency",
  );
  assert.equal(unsupported(node)[0].code, "unknown-verb");
  assert.deepEqual(errors(node), []);
});

test("unknown keywords stay on the node for preservation", () => {
  const node = record(
    "2026-09-03 spend groceries 63.42 account=visa category=food",
  );
  assert.equal(keywordValue(node, "category"), "food");
  assert.equal(
    serializeNode(node),
    "2026-09-03 spend groceries 63.42 account=visa category=food",
  );
});

test("envelope definitions reject a currency", () => {
  const node = record(
    "2026-09-01 envelope groceries budget=500.00 currency=EUR",
  );
  const error = errors(node).find(
    (entry) => entry.code === "forbidden-keyword",
  );
  assert.ok(error);
  assert.match(error.message, /one currency/);
});

test("the none sentinel clears properties, quoted text does not", () => {
  const cleared = record("2026-11-01 envelope groceries budget=none");
  assert.deepEqual(errors(cleared), []);
  assert.equal(definitionProperty(cleared, "budget").cleared, true);
  assert.equal(
    serializeNode(cleared),
    "2026-11-01 envelope groceries budget=none",
  );

  const literal = record('2026-11-01 envelope groceries note="none"');
  assert.equal(definitionProperty(literal, "note").cleared, false);
  assert.equal(definitionProperty(literal, "note").value, "none");
  assert.equal(
    serializeNode(literal),
    '2026-11-01 envelope groceries note="none"',
  );

  const plainNote = record("2026-11-01 envelope groceries note=Household bits");
  assert.equal(definitionProperty(plainNote, "note").cleared, false);
  assert.equal(
    isCleared(plainNote.keywords.find((k) => k.key === "note")),
    false,
  );
});

test("envelope definitions take accumulates as a boolean", () => {
  const fund = record(
    "2026-01-01 envelope insurance budget=1450.00 accumulates=true",
  );
  assert.deepEqual(errors(fund), []);
  assert.equal(keywordValue(fund, "accumulates"), "true");
  assert.equal(
    serializeNode(fund),
    "2026-01-01 envelope insurance budget=1450.00 accumulates=true",
  );

  const off = record("2026-02-01 envelope insurance accumulates=false");
  assert.equal(keywordValue(off, "accumulates"), "false");
});

test("accumulates is a core keyword, so strict-keys accepts it", () => {
  const node = record(
    "2026-01-01 envelope savings budget=400.00 accumulates=true",
  );
  assert.deepEqual(errors(node), []);
  assert.deepEqual(
    unknownKeywords(node, { strictKeys: true, allow: new Set() }),
    [],
  );
});

test("period is reserved: preserved, but not core", () => {
  const node = record("2026-01-01 envelope food budget=150.00 period=week");
  // Parses cleanly: whether a tool applies it is a model question, not syntax.
  assert.deepEqual(errors(node), []);
  assert.equal(
    serializeNode(node),
    "2026-01-01 envelope food budget=150.00 period=week",
  );
  // Not core vocabulary, so a strict-keys file has to declare it.
  assert.equal(
    unknownKeywords(node, { strictKeys: true, allow: new Set() }).length,
    1,
  );
  assert.deepEqual(
    unknownKeywords(node, {
      strictKeys: true,
      allow: new Set(["envelope.period"]),
    }),
    [],
  );
});

test("budget values honour none, quoting and precision", () => {
  assert.equal(
    recordBudget(record("2026-01-01 envelope a budget=none"), 2).cleared,
    true,
  );
  assert.equal(
    recordBudget(record("2026-01-01 envelope a budget=400"), 2).minor,
    40000,
  );
  const bad = recordBudget(record('2026-01-01 envelope a budget="none"'), 2);
  assert.ok(bad.error);
  const precise = recordBudget(record("2026-01-01 envelope a budget=1.234"), 2);
  assert.ok(precise.error);
});

test("envelope names cannot collide with amounts, dates or the sentinel", () => {
  assert.deepEqual(errors(record("2026-01-01 envelope car-repairs")), []);
  const upper = record("2026-01-01 envelope Groceries");
  assert.deepEqual(errors(upper), []);
  assert.equal(upper.issues[0].severity, "warning");
  assert.ok(errors(record("2026-01-01 envelope 2026-01-01")).length > 0);
  assert.ok(errors(record("2026-01-01 envelope 42")).length > 0);
  assert.ok(errors(record("2026-01-01 envelope none")).length > 0);
  assert.deepEqual(errors(record("2026-01-01 envelope 旅行")), []);
});

test("quotes only when necessary", () => {
  assert.equal(formatValue("Target"), "Target");
  assert.equal(formatValue("Whole Foods"), '"Whole Foods"');
  assert.equal(formatValue("a=b"), '"a=b"');
  assert.equal(formatValue('say "hi"'), '"say \\"hi\\""');
  assert.equal(formatValue("C:\\Users"), '"C:\\\\Users"');
  assert.equal(formatValue("none", { forceQuote: true }), '"none"');
  assert.equal(formatValue(""), '""');
});

test("creates and edits records through helpers", () => {
  const created = createRecord({
    date: "2026-09-03",
    verb: "spend",
    values: {
      envelope: "groceries",
      amount: "42.18",
      account: "mastercard",
      merchant: "Whole Foods Market",
      note: "Weekly shop",
    },
  });
  assert.deepEqual(errors(created), []);
  assert.equal(
    serializeNode(created),
    '2026-09-03 spend groceries 42.18 account=mastercard merchant="Whole Foods Market" note="Weekly shop"',
  );

  const note = createRecord({
    date: "2026-09-10",
    verb: "note",
    values: { text: "Stocked  up  for the month" },
  });
  assert.deepEqual(errors(note), []);
  assert.equal(
    serializeNode(note),
    "2026-09-10 note Stocked  up  for the month",
  );

  const edited = setKeyword(created, "merchant", "Target");
  assert.equal(keywordValue(edited, "merchant"), "Target");
  assert.equal(keywordValue(edited, "account"), "mastercard");

  const removed = setKeyword(edited, "note", "");
  assert.equal(keywordValue(removed, "note"), "");

  const extra = setKeyword(removed, "category", "food");
  assert.equal(
    serializeNode(extra),
    "2026-09-03 spend groceries 42.18 account=mastercard merchant=Target category=food",
  );

  // A definition that clears a note writes the sentinel unquoted.
  const cleared = createRecord({
    date: "2026-11-01",
    verb: "envelope",
    values: { envelope: "groceries", note: "none" },
  });
  assert.equal(
    serializeNode(cleared),
    '2026-11-01 envelope groceries note="none"',
  );
});

test("parses documents and file declarations", () => {
  const text = [
    "!options version=1.0",
    "!options currency=EUR",
    '!meta ui.theme="dark"',
    "",
    "2026-01-01 envelope groceries budget=500",
    "2026-01-02 allocate groceries 500.00",
    "",
  ].join("\n");
  const doc = parseDocument(text);
  assert.equal(doc.nodes.length, 6);
  assert.equal(doc.nodes[3].kind, "blank");
  assert.equal(doc.options.version, "1.0");
  assert.equal(doc.options.currency, "EUR");
  assert.equal(doc.fileMeta.get("ui.theme").value, "dark");
  assert.deepEqual(doc.issues, []);
});

test("version and options rules", () => {
  assert.equal(parseDocument("!options version=1.0").options.version, "1.0");
  assert.ok(
    parseDocument("!options version=1").issues.some(
      (entry) => entry.code === "options-version",
    ),
  );
  assert.ok(
    parseDocument("!options version=v1.0").issues.some(
      (entry) => entry.code === "options-version",
    ),
  );
  // Identical duplicates are harmless; conflicting values are invalid.
  assert.deepEqual(
    parseDocument("!options currency=USD\n!options currency=USD").issues,
    [],
  );
  assert.ok(
    parseDocument("!options currency=USD\n!options currency=EUR").issues.some(
      (entry) => entry.code === "options-currency",
    ),
  );
  // A different, well-formed version is unsupported rather than invalid.
  const newer = parseDocument("!options version=1.1");
  assert.equal(newer.options.unsupportedVersion, "1.1");
  assert.equal(
    newer.issues.find((entry) => entry.code === "version-unsupported").severity,
    "unsupported",
  );
  assert.ok(
    parseDocument("!options format=2").issues.some(
      (entry) => entry.code === "options-unknown",
    ),
  );
});

test("conflicting file metadata is invalid, not last-wins", () => {
  const doc = parseDocument('!meta ui.theme="dark"\n!meta ui.theme="light"');
  assert.ok(doc.issues.some((entry) => entry.code === "meta-conflict"));
  assert.equal(doc.fileMeta.get("ui.theme").value, "dark");
});

test("handles CRLF input and missing trailing newline", () => {
  const doc = parseDocument(
    "2026-01-01 envelope groceries\r\n2026-01-02 assign groceries 5.00",
  );
  assert.equal(doc.nodes.length, 2);
  assert.equal(doc.nodes[0].verb, "envelope");
  assert.deepEqual(doc.nodes[1].issues, []);
});

test("reports schema problems without throwing", () => {
  assert.equal(
    record("2026-09-03 spend groceries").issues.some(
      (entry) => entry.code === "missing-argument",
    ),
    true,
  );
  assert.ok(
    errors(record("2026-09-03 spend groceries 42.18 extra")).length > 0,
  );
  assert.ok(
    errors(record("2026-09-03 spend groceries 4 account=visa extra")).length >=
      1,
  );
  assert.ok(errors(record("not a record")).length > 0);
});
