import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { AdfNode } from "../../src/render";

const { load, highlighting, decorate, EditorState, Fragment, Slice, schema } = require("../../model.bundle.js") as
  typeof import("../../src/wysiwyg/bundle");

type State = ReturnType<typeof EditorState.create>;

const text = (words: string): AdfNode[] => (words ? [{ type: "text", text: words }] : []);
const code = (words: string, language = "typescript"): AdfNode => ({ type: "codeBlock", attrs: { language }, content: text(words) });
const para = (words: string): AdfNode => ({ type: "paragraph", content: text(words) });
const start = (...content: AdfNode[]) =>
  EditorState.create({ doc: load({ type: "doc", content }).doc, plugins: [highlighting()] });

/** The colours the page has, and those it would have if all were made anew. */
function same(state: State, what: string): void {
  const list = (set: ReturnType<typeof decorate>) =>
    set.find().map((d) => `${d.from}-${d.to} ${(d as unknown as { type: { attrs: { class: string } } }).type.attrs.class}`).sort();
  const shown = list(state.plugins[0].getState(state));
  assert.deepEqual(shown, list(decorate(state.doc)), what);
}

const PAGE = [para("one"), code("const a = 1; // x"), code('let s = "y";'), para("two"), { type: "panel", attrs: { panelType: "info" }, content: [para("in"), code("return null;")] }, code("")] as AdfNode[];

test("the colours follow each kind of change", () => {
  let state = start(...PAGE);
  same(state, "at first");
  const first = state.doc.child(0).nodeSize;
  const step = (what: string, change: (s: State) => Parameters<State["apply"]>[0]) => {
    state = state.apply(change(state));
    same(state, what);
  };
  step("typing before", (s) => s.tr.insertText("more ", 1));
  step("typing in code", (s) => s.tr.insertText("const ", s.doc.child(0).nodeSize + 1));
  step("a comment that takes in the rest", (s) => s.tr.insertText("/*", s.doc.child(0).nodeSize + 1));
  step("another language, by a step with no range", (s) => s.tr.setNodeAttribute(s.doc.child(0).nodeSize, "language", "python"));
  step("the same content put back", (s) => s.tr.replaceWith(0, s.doc.content.size, s.doc.content));
  step("made a paragraph", (s) => s.tr.setBlockType(s.doc.child(0).nodeSize + 1, s.doc.child(0).nodeSize + 1, schema.nodes.paragraph));
  step("two changes at once", (s) => s.tr.insertText("let ", s.doc.content.size - 1).insertText("x", 1));
  assert.ok(first > 0);
});

test("the colours are those of a page made anew, after any edits", () => {
  let seed = 7;
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  for (let round = 0; round < 40; round++) {
    let state = start(...PAGE);
    const cut: InstanceType<typeof Slice>[] = [];
    for (let i = 0; i < 40; i++) {
      const size = state.doc.content.size;
      const from = random(size + 1);
      const to = Math.min(size, from + random(12));
      const { tr } = state;
      try {
        const kind = random(5);
        if (kind === 0) tr.insertText(["const ", '"', "/*", "\n", "x"][random(5)], from);
        else if (kind === 1) (cut.push(state.doc.slice(from, to)), tr.delete(from, to));
        else if (kind === 2 && cut.length) tr.replaceRange(from, from, cut[random(cut.length)]);
        else if (kind === 3) tr.insert(from, Fragment.from(state.doc.child(random(state.doc.childCount))));
        else tr.split(from);
      } catch {
        // Not a change that can be made there.
        continue;
      }
      state = state.apply(tr);
      same(state, `round ${round}, edit ${i}`);
    }
  }
});
