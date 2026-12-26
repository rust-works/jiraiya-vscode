import { spawnSync } from "node:child_process";
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { read, write } from "../../src/wysiwyg/session";

const { load, save, typed, matches, INSERTS, EditorState, TextSelection } = require("../../model.bundle.js") as
  typeof import("../../src/wysiwyg/bundle");

type State = ReturnType<typeof EditorState.create>;

const signal = new AbortController().signal;
const jiraiya = process.env.JFM_TEST_JIRAIYA ?? "jiraiya";
const able = spawnSync(jiraiya, ["convert", "splice", "--help"]).status === 0;
const skip = able ? false : "this jiraiya has no `convert splice`; set JFM_TEST_JIRAIYA";

const empty = () => {
  const { doc } = load({ type: "doc", content: [] });
  return EditorState.create({ doc, selection: TextSelection.create(doc, 1) });
};

/** Types as the keyboard does, one character at a time. */
function type(state: State, text: string): State {
  for (const c of text) {
    const { from, to } = state.selection;
    state = state.apply(typed(state, from, to, c) ?? state.tr.insertText(c));
  }
  return state;
}

const shape = (state: State) => JSON.stringify(save(state.doc).content);

test("Markdown typed at the start of a line makes the block", () => {
  const made: [string, string][] = [
    ["# ", "heading"], ["### ", "heading"], ["* ", "bulletList"], ["- ", "bulletList"], ["3. ", "orderedList"],
    ["> ", "blockquote"], ["[] ", "taskList"], ["<> ", "decisionList"], ["```rust ", "codeBlock"], ["--- ", "rule"],
  ];
  for (const [keys, block] of made) {
    const state = type(empty(), `${keys}x`);
    assert.equal(state.doc.firstChild!.type.name, block, keys);
    assert.ok(state.doc.textContent === "x", `${keys}: ${state.doc.textContent}`);
  }
});

test("Markdown typed around words formats them, and nothing else does", () => {
  const marked: [string, string][] = [
    ["a **b c**", "strong"], ["a *b*", "em"], ["a _b_", "em"], ["a ~~b~~", "strike"], ["a `b`", "code"],
    ["a [b](https://x.test)", "link"],
  ];
  for (const [keys, mark] of marked) {
    const last = type(empty(), keys).doc.firstChild!.lastChild!;
    assert.deepEqual(last.marks.map((m) => m.type.name), [mark], keys);
    assert.doesNotMatch(last.text!, /[*_~`\[\]]/, keys);
  }
  for (const keys of ["2 * 3 * 4", "snake_case_name", "a ** b **", "https://x.test", "`a **b**"]) {
    assert.equal(type(empty(), keys).doc.textContent, keys);
  }
});

test("an emoji name and two slashes make their nodes", () => {
  assert.match(shape(type(empty(), "a :tada:")), /"emoji"/);
  assert.match(shape(type(empty(), "due //")), /"date"/);
  assert.equal(type(empty(), ":nosuchname:").doc.textContent, ":nosuchname:");
});

test("the slash menu finds items by their words, with what follows", () => {
  assert.equal(matches("pan")[0].insert.title, "Info panel");
  assert.deepEqual([matches("status blue In review")[0].insert.title, matches("status blue In review")[0].argument], ["Status, blue", "In review"]);
  assert.equal(matches("status Blocked")[0].argument, "Blocked");
  assert.deepEqual(matches("nothing like it"), []);
});

// Each thing the menu inserts is typed in, and must reach the file.
test("everything the menu inserts can be written to the file", { skip }, async () => {
  const failures: string[] = [];
  for (const insert of INSERTS) {
    const text = "Before.\n";
    const before = await read(jiraiya, text, signal);
    const { doc } = load(before.adf);
    let state: State = EditorState.create({ doc, selection: TextSelection.create(doc, doc.content.size - 1) });
    // A new line, as Enter makes.
    state = state.apply(state.tr.split(state.selection.from));
    assert.ok(insert.run("")(state, (tr) => (state = state.apply(tr))), insert.title);
    state = type(state, "word");
    const written = await write(jiraiya, text, before, save(state.doc), signal);
    if (!written.ok) failures.push(`${insert.title}: ${written.reason}`);
    else if (!written.text.startsWith("Before.\n")) failures.push(`${insert.title}: ${written.text}`);
  }
  assert.deepEqual(failures, []);
});

test("a document typed from nothing reaches the file as JFM", { skip }, async () => {
  const before = await read(jiraiya, "", signal);
  let state = empty();
  const enter = () => (state = state.apply(state.tr.split(state.selection.from)));
  state = type(state, "## Plan");
  enter();
  state = state.apply(state.tr.setBlockType(state.selection.from, state.selection.from, state.schema.nodes.paragraph));
  state = type(state, "Ship **soon** with `care` :tada:");
  enter();
  state = type(state, "[] write");
  const written = await write(jiraiya, "", before, save(state.doc), signal);
  assert.ok(written.ok, written.ok ? "" : written.reason);
  assert.equal(written.text, "## Plan\n\nShip **soon** with `care` :tada:{shortName=\":tada:\"}\n\n- [ ] write\n");
});
