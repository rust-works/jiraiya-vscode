import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import type { Node } from "@atlaskit/editor-prosemirror/model";
import { runSplice, runToAdf } from "../../src/convert";
import { editAdf } from "../../src/edit";
import type { AdfNode } from "../../src/render";
import { parseMessage } from "../../src/wysiwyg/messages";
import { stringifyLike } from "../../src/wysiwyg/numbers";
import { meaning, read, write } from "../../src/wysiwyg/session";

const root = resolve(__dirname, "../../..");
// The model as the page has it: bundled, with Atlassian's feature flags off.
const { load, save } = require("../../model.bundle.js") as typeof import("../../src/wysiwyg/model");

const fixture = JSON.parse(readFileSync(join(root, "test/fixtures/coverage.json"), "utf8")) as Record<
  string,
  { name: string; adf: AdfNode; jfm?: string }[]
>;
const doc = (...content: AdfNode[]) => ({ version: 1, type: "doc", content }) as AdfNode;
const para = (text: string, attrs?: AdfNode["attrs"]): AdfNode => ({
  type: "paragraph",
  ...(attrs ? { attrs } : {}),
  content: [{ type: "text", text }],
});

test("every document of the fixture leaves the editor as it came", () => {
  for (const group of ["pairs", "marks", "variants", "examples"]) {
    for (const { name, adf } of fixture[group]) assert.deepEqual(save(load(adf).doc), adf, name);
  }
});

test("a node the schema cannot hold is locked, and keeps its ADF", () => {
  const adf = doc(para("a"), { type: "novelty", attrs: { x: 1 } }, para("b"));
  const loaded = load(adf);
  assert.deepEqual(loaded.locked, ["novelty"]);
  const changed = loaded.doc.copy(loaded.doc.content.cut(loaded.doc.child(0).nodeSize));
  assert.deepEqual(save(changed).content, adf.content!.slice(1));
});

test("a copy of a block does not take its localId", () => {
  const loaded = load(doc(para("a", { localId: "one" })));
  const block = loaded.doc.child(0);
  const twice = loaded.doc.copy(loaded.doc.content.addToEnd(block));
  assert.deepEqual(save(twice).content, [para("a", { localId: "one" }), para("a")]);
});

test("an empty document has somewhere to type, and is unchanged until then", () => {
  const loaded = load(doc());
  assert.equal(loaded.doc.childCount, 1);
  assert.deepEqual(save(loaded.doc), doc());
});

test("numbers that were not touched are spelled as before", () => {
  const original = '{"type":"doc","content":[{"type":"a","attrs":{"width":100.0,"n":1e3}},{"type":"b","text":"x 1.0"}]}';
  const value = JSON.parse(original);
  assert.equal(stringifyLike(value, original), original);
  value.content[1].text = "y";
  assert.equal(stringifyLike(value, original), original.replace("x 1.0", "y"));
});

test("meaning ignores what may be written in more than one way", () => {
  const a = doc({ type: "text", text: "t", attrs: { localId: "" }, marks: [{ type: "em" }, { type: "strong" }] });
  const b = doc({ marks: [{ type: "strong" }, { type: "em" }], text: "t", type: "text" });
  assert.equal(meaning(a), meaning(b));
  assert.notEqual(meaning(a), meaning(doc(para("t"))));
});

test("only well-formed messages from the page are obeyed", () => {
  assert.deepEqual(parseMessage({ type: "undo", more: 1 }), { type: "undo" });
  const edit = { type: "edit", seq: 1, revision: 2, adf: doc(para("a")) };
  assert.deepEqual(parseMessage(edit), edit);
  let deep: AdfNode = para("a");
  for (let i = 0; i < 200; i++) deep = { type: "panel", content: [deep] };
  for (const message of [
    null,
    "undo",
    { type: "workbench.action.quit" },
    { ...edit, seq: -1 },
    { ...edit, revision: "2" },
    { ...edit, adf: para("a") },
    { ...edit, adf: doc({ type: 3 } as unknown as AdfNode) },
    { ...edit, adf: doc(deep) },
  ]) {
    assert.equal(parseMessage(message), undefined, JSON.stringify(message)?.slice(0, 80));
  }
});

// ---- With jiraiya ----

const jiraiya = process.env.JFM_TEST_JIRAIYA ?? "jiraiya";
const able = spawnSync(jiraiya, ["convert", "splice", "--help"]).status === 0;
const skip = able ? false : "this jiraiya has no `convert splice`; set JFM_TEST_JIRAIYA";
const signal = new AbortController().signal;

/** Types `typed` into the first text of block `index`, as the editor would. */
function type(adf: AdfNode, index: number, typed: string): AdfNode | undefined {
  const { doc: before } = load(adf);
  let offset = 0;
  for (let i = 0; i < index; i++) offset += before.child(i).nodeSize;
  let at: number | undefined;
  before.child(index).descendants((node, pos) => {
    at ??= node.isText ? offset + 1 + pos : undefined;
    return at === undefined;
  });
  if (at === undefined) return undefined;
  // The bundle has its own copy of ProseMirror, so its own classes are used.
  const changed = before.replace(at, at, before.slice(0, 0));
  const state = changed.type.schema.text(typed, before.nodeAt(at)!.marks);
  return save(replaceText(before, at, state));
}

/** `doc` with `text` put in at `pos`. */
function replaceText(doc: Node, pos: number, text: Node): Node {
  const at = doc.resolve(pos);
  let node = at.parent.copy(at.parent.content.cut(0, at.parentOffset).addToEnd(text).append(at.parent.content.cut(at.parentOffset)));
  for (let depth = at.depth - 1; depth >= 0; depth--) node = at.node(depth).copy(at.node(depth).content.replaceChild(at.index(depth), node));
  return node;
}

/** How many lines differ, between the common start and end of two texts. */
function differing(a: string, b: string): number {
  const [x, y] = [a.split("\n"), b.split("\n")];
  let head = 0;
  while (head < x.length && x[head] === y[head]) head++;
  let tail = 0;
  while (tail < x.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
  return x.length - head - tail;
}

const pages: [string, string][] = [
  ["page.md", readFileSync(join(root, "examples/page.md"), "utf8")],
  ...fixture.examples.map((e): [string, string] => [e.name, e.jfm!]),
];

test("unedited, every example is written back byte for byte", { skip }, async () => {
  for (const [name, text] of pages) {
    for (const source of name === "page.md" ? [text, text.replaceAll("\n", "\r\n")] : [text]) {
      const before = await read(jiraiya, source, signal);
      assert.equal(before.readOnly, undefined, name);
      const written = await write(jiraiya, source, before, save(load(before.adf).doc), signal);
      assert.ok(written.ok, `${name}: ${written.ok || written.reason}`);
      assert.equal(written.text, source, name);
    }
  }
});

test("a typed character changes only its block", { skip }, async () => {
  let edits = 0;
  for (const [name, text] of pages) {
    const before = await read(jiraiya, text, signal);
    for (let index = 0; index < Math.min(before.adf.content?.length ?? 0, 4); index++) {
      const adf = type(before.adf, index, "Q");
      if (!adf) continue;
      const written = await write(jiraiya, text, before, adf, signal);
      assert.ok(written.ok, `${name} block ${index}: ${written.ok || written.reason}`);
      assert.notEqual(written.text, text);
      assert.equal(differing(text, written.text), 1, `${name} block ${index}`);
      edits++;
    }
  }
  assert.ok(edits > 30, String(edits));
});

test("what JFM cannot say, or Atlassian would not take, is refused", { skip }, async () => {
  const text = "One.\n\n- [ ] a\n";
  const before = await read(jiraiya, text, signal);
  const refused = async (change: (adf: AdfNode) => void) => {
    const adf = structuredClone(before.adf);
    change(adf);
    const written = await write(jiraiya, text, before, adf, signal);
    assert.equal(written.ok, false);
    return written.ok ? "" : written.reason;
  };
  // An empty task without a localId cannot be said in JFM.
  assert.match(
    await refused((d) => d.content![1].content!.push({ type: "taskItem", attrs: { state: "TODO" } })),
    /cannot say/,
  );
  await refused((d) => (d.content![0].content![0].marks = [{ type: "textColor", attrs: { color: "red" } }]));
  await refused((d) =>
    d.content!.push({
      type: "panel",
      attrs: { panelType: "info" },
      content: [{ type: "expand", attrs: { title: "x" }, content: [{ type: "paragraph" }] }],
    }),
  );
});

test("ticking a task in the preview leaves a card's numbers as they were", { skip }, async () => {
  const text = "- [ ] a\n\n::card[https://example.com/]{width=100.0}\n";
  const run = await runToAdf(jiraiya, text, signal, { validate: false, sourceMap: true });
  const { adf } = JSON.parse(run.stdout) as { adf: AdfNode };
  const edited = editAdf(adf, { type: "task", revision: 1, index: 0, done: true })!;
  const spliced = await runSplice(jiraiya, text, edited, run.stdout.trim(), signal);
  assert.equal(spliced.stdout, text.replace("[ ]", "[x]"), spliced.stderr);
});

test("a file that fails validation is read only", { skip }, async () => {
  const before = await read(jiraiya, ":::panel{type=info}\n:::expand{title=E}\nx\n:::\n:::\n", signal);
  assert.match(before.readOnly!, /validation/);
});

test("an older jiraiya shows the page, read only", { skip: skip || process.platform === "win32" }, async () => {
  const folder = mkdtempSync(join(tmpdir(), "jfm-old-"));
  try {
    const old = join(folder, "jiraiya");
    const real = spawnSync("which", [jiraiya], { encoding: "utf8" }).stdout.trim();
    writeFileSync(old, `#!/bin/sh\n[ "$2" = splice ] && exit 2\nexec '${real}' "$@"\n`);
    chmodSync(old, 0o755);
    const before = await read(old, "Text\n", signal);
    assert.match(before.readOnly!, /newer jiraiya/);
    assert.equal(before.adf.content?.length, 1);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
