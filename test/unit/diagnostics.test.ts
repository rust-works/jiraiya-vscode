import { strict as assert } from "node:assert";
import { test } from "node:test";
import { isJfm, parseOutput } from "../../src/diagnostics";

const FRONTMATTER = "---\ntype: jira\nkey: A-1\n---\n";

test("recognises JFM frontmatter as jiraiya does", () => {
  assert.ok(isJfm(FRONTMATTER));
  assert.ok(isJfm("\uFEFF\n---\r\ntype: 'confluence' # kept\r\n---\r\n"));
  assert.ok(isJfm("---\ninstance: https://x.atlassian.net\n---\n"));
  assert.ok(!isJfm("---\ntitle: A blog post\n---\n"));
  assert.ok(!isJfm("# Heading\ntype: jira\n"));
});

test("counts a reported line from after the frontmatter", () => {
  const text = FRONTMATTER + "\nintro\n\n:::panel{type=info}\n:::expand{title=x}\nhi\n:::\n:::\n";
  const stderr =
    "Error: invalid ADF nesting — `expand` cannot be a child of `panel` at /1/0.\n" +
    'hint: invert the nesting.\n  at line 6, column 1\n  in text: "hi"\n';
  const [p] = parseOutput(stderr, 1, text);
  assert.equal(text.split("\n")[p.line], "hi");
  assert.equal(p.severity, "error");
});

test("keeps the line numbers of a file without JFM frontmatter", () => {
  const stderr = "Error: line 2: `:date[soon]` is not a date\n";
  const [p] = parseOutput(stderr, 1, "a\nx :date[soon]\n");
  assert.equal(p.line, 1);
});

test("reports each violation separately, and says when it cannot place one", () => {
  const one = "invalid ADF attribute — 'status.color' is invalid.\nhint: fix it.";
  const problems = parseOutput(`Error: ${one}\n\n${one}\n`, 1, "a\nb\n");
  assert.equal(problems.length, 2);
  assert.deepEqual(problems.map((p) => [p.line, p.located]), [[0, false], [0, false]]);
});

test("places a warning by the source it quotes", () => {
  const text = "a\n\n:::panel{type=info bogus=1}\nx\n:::\n";
  const stderr =
    "warning: Ignored `bogus=1` on the panel `:::panel{type=info bogus=1}`, which reads only `type`\n";
  const [p] = parseOutput(stderr, 0, text);
  assert.deepEqual([p.line, p.severity], [2, "warning"]);
});

test("places a stray table line by the line itself", () => {
  const text = "::::table\n:::tr\ntext\n:::\n::::\n";
  const [p] = parseOutput("Error: `:::tr` holds only cells, but has the line `text`; move it\n", 1, text);
  assert.equal(p.line, 2);
});

test("places a frontmatter YAML error inside the frontmatter", () => {
  const stderr =
    "Error: Failed to parse JFM frontmatter YAML\n  Caused by: bad node at line 3 column 1\n";
  const [p] = parseOutput(stderr, 1, "---\ntype: jira\nkey: [\n---\nx\n");
  assert.equal(p.line, 3);
});

test("reports nothing for a clean run", () => {
  assert.deepEqual(parseOutput("", 0, "fine\n"), []);
});
