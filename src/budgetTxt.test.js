import test from "node:test";
import assert from "node:assert/strict";
import {
  createRecord,
  formatValue,
  keywordValue,
  parseDocument,
  parseLine,
  positionalValue,
  serializeNode,
  setKeyword,
  tokenize,
} from "./budgetTxt.js";

const record = (line) => parseLine(line, 0);
const errors = (node) => node.issues.filter((i) => i.severity === "error");

test("tokenizes quoted values and escapes", () => {
  const { tokens } = tokenize(
    'spend 42.18 groceries merchant="Bob\'s \\"Market\\""',
  );
  assert.equal(tokens.length, 4);
  assert.equal(tokens[3].value, 'merchant=Bob\'s "Market"');
  assert.equal(tokenize('note "unterminated').error !== undefined, true);
});

test("parses the README example lines", () => {
  const spend = record(
    '2026-09-03 spend 42.18 groceries account=mastercard merchant="Target"',
  );
  assert.equal(spend.kind, "record");
  assert.deepEqual(errors(spend), []);
  assert.equal(positionalValue(spend, "amount"), "42.18");
  assert.equal(positionalValue(spend, "envelope"), "groceries");
  assert.equal(keywordValue(spend, "account"), "mastercard");
  assert.equal(keywordValue(spend, "merchant"), "Target");

  const move = record("2026-09-08 move 50 groceries dining");
  assert.deepEqual(errors(move), []);
  assert.equal(positionalValue(move, "from"), "groceries");
  assert.equal(positionalValue(move, "to"), "dining");

  const close = record("2026-09-30 close envelope vacation");
  assert.deepEqual(errors(close), []);
  assert.equal(positionalValue(close, "envelope"), "vacation");
});

test("round-trips untouched lines byte-for-byte", () => {
  const lines = [
    "!options version=1.0",
    "!options currency=USD",
    '!meta accounts.mastercard.icon="credit-card"',
    "2026-09-01 envelope groceries budget=500",
    "2026-09-01 allocate 500 groceries",
    "2026-09-03 spend 42.18 groceries account=mastercard merchant=Target",
    '2026-09-03 spend 42.18 groceries merchant="Whole Foods Market" note="a \\"quote\\""',
    "2026-09-08 move 50 groceries dining",
    '2026-09-10 note "Stocked up for the month"',
    '2026-09-11 meta accounts.mastercard.cycle "19..20"',
    "2026-09-30 close envelope vacation",
    "2026-09-30 balance entertainment -50",
  ];
  for (const line of lines) {
    assert.equal(serializeNode(record(line)), line);
  }
});

test("canonicalizes unquoted multi-word notes", () => {
  assert.equal(
    serializeNode(record("2026-09-10 note Stocked up for the month")),
    '2026-09-10 note "Stocked up for the month"',
  );
});

test("collapses insignificant whitespace but keeps values", () => {
  const node = record(
    '2026-09-03   spend   42.18   groceries   merchant="Whole Foods"',
  );
  assert.equal(
    serializeNode(node),
    '2026-09-03 spend 42.18 groceries merchant="Whole Foods"',
  );
});

test("reports schema problems without throwing", () => {
  assert.equal(errors(record("2026-09-03 spend 42.18")).length, 1);
  assert.equal(
    errors(record("2026-09-03 spend 42.18 groceries extra")).length,
    1,
  );
  assert.equal(errors(record("2026-09-03 spend -42.18 groceries")).length, 1);
  assert.equal(errors(record("2026-09-03 spend 4x.18 groceries")).length, 1);
  assert.equal(errors(record("2026-09-03 close account vacation")).length, 1);
  assert.ok(
    errors(record("2026-09-03 spend 4 groceries account=visa extra")).length >=
      1,
  );
  assert.equal(errors(record("2026-13-03 spend 4 groceries")).length, 1);
  assert.equal(errors(record("not a record")).length, 1);
});

test("unknown verbs are preserved as unsupported lines", () => {
  const node = record("2026-09-03 reinvest 100 groceries fund=emergency");
  assert.equal(node.kind, "unsupported");
  assert.equal(
    serializeNode(node),
    "2026-09-03 reinvest 100 groceries fund=emergency",
  );
  assert.equal(errors(node)[0].code, "unknown-verb");
});

test("unknown keywords stay on the node for preservation", () => {
  const node = record(
    "2026-09-03 spend 63.42 groceries account=visa category=food",
  );
  assert.equal(keywordValue(node, "category"), "food");
  assert.equal(
    serializeNode(node),
    "2026-09-03 spend 63.42 groceries account=visa category=food",
  );
});

test("note takes the rest of the line as text", () => {
  const node = record("2026-09-10 note Stocked up for the month");
  assert.equal(positionalValue(node, "text"), "Stocked up for the month");
  assert.deepEqual(errors(node), []);
  assert.equal(
    serializeNode(node),
    '2026-09-10 note "Stocked up for the month"',
  );
});

test("meta values that contain '=' must be quoted", () => {
  const plain = record("2026-01-01 meta accounts.mastercard.due 28");
  assert.equal(positionalValue(plain, "value"), "28");
  const quoted = record('2026-01-01 meta ui.accent "#ff0000"');
  assert.equal(positionalValue(quoted, "value"), "#ff0000");
  const assigned = record('2026-01-01 meta ui.rule "a=b"');
  assert.equal(positionalValue(assigned, "value"), "a=b");
  assert.deepEqual(errors(assigned), []);
});

test("envelope names are validated with warnings for non-canonical names", () => {
  const fine = record("2026-01-01 envelope car-repairs");
  assert.deepEqual(errors(fine), []);
  const upper = record("2026-01-01 envelope Groceries");
  assert.deepEqual(errors(upper), []);
  assert.equal(upper.issues[0].severity, "warning");
  const bad = record("2026-01-01 envelope 2026-01-01");
  assert.equal(errors(bad).length, 1);
  const unicode = record("2026-01-01 envelope 旅行");
  assert.deepEqual(errors(unicode), []);
});

test("quotes only when necessary", () => {
  assert.equal(formatValue("Target"), "Target");
  assert.equal(formatValue("Whole Foods"), '"Whole Foods"');
  assert.equal(formatValue("a=b"), '"a=b"');
  assert.equal(formatValue('say "hi"'), '"say \\"hi\\""');
  assert.equal(formatValue("C:\\Users"), '"C:\\\\Users"');
  assert.equal(formatValue(""), '""');
});

test("creates and edits records through helpers", () => {
  const created = createRecord({
    date: "2026-09-03",
    verb: "spend",
    values: {
      amount: "42.18",
      envelope: "groceries",
      account: "mastercard",
      merchant: "Whole Foods Market",
      note: "Weekly shop",
    },
  });
  assert.deepEqual(errors(created), []);
  assert.equal(
    serializeNode(created),
    '2026-09-03 spend 42.18 groceries account=mastercard merchant="Whole Foods Market" note="Weekly shop"',
  );

  const edited = setKeyword(created, "merchant", "Target");
  assert.equal(keywordValue(edited, "merchant"), "Target");
  assert.equal(keywordValue(edited, "account"), "mastercard");

  const removed = setKeyword(edited, "note", "");
  assert.equal(keywordValue(removed, "note"), "");
  assert.equal(removed.keywords.length, 2);

  const extra = setKeyword(removed, "category", "food");
  assert.equal(
    serializeNode(extra),
    "2026-09-03 spend 42.18 groceries account=mastercard merchant=Target category=food",
  );
});

test("parses documents and file declarations", () => {
  const text = [
    "!options version=1.0",
    "!options currency=EUR",
    '!meta ui.theme="dark"',
    "",
    "2026-01-01 envelope groceries budget=500",
    "2026-01-02 allocate 500 groceries",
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

test("reports unknown options and conflicting versions", () => {
  const doc = parseDocument(
    "!options format=2\n!options version=1.0\n!options version=2.0",
  );
  const codes = doc.issues.map((issue) => issue.code);
  assert.ok(codes.includes("options-unknown"));
  assert.ok(codes.includes("options-version"));
});

test("handles CRLF input and missing trailing newline", () => {
  const doc = parseDocument(
    "2026-01-01 envelope groceries\r\n2026-01-02 allocate 5 groceries",
  );
  assert.equal(doc.nodes.length, 2);
  assert.equal(doc.nodes[0].verb, "envelope");
  assert.deepEqual(doc.nodes[1].issues, []);
});
