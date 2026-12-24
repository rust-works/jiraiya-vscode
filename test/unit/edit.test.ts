import { strict as assert } from "node:assert";
import { test } from "node:test";
import { lacksSourceMap } from "../../src/convert";
import {
  blockLines,
  blockSource,
  changedRange,
  editAdf,
  onlyBlockChanged,
  parseRequest,
  spliceRefusal,
} from "../../src/edit";
import { AdfNode, renderAdf } from "../../src/render";

const status = (text: string, color = "blue"): AdfNode => ({ type: "status", attrs: { text, color } });
const task = (state: string, ...content: AdfNode[]): AdfNode => ({ type: "taskItem", attrs: { state }, content });
const doc: AdfNode = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 1 }, content: [status("A")] },
    {
      type: "taskList",
      content: [
        task("TODO", status("B")),
        { type: "taskList", content: [task("DONE")] },
      ],
    },
    { type: "paragraph", content: [status("C", "#ff0000")] },
  ],
};

test("marks blocks, tasks and statuses in document order, only when editable", () => {
  const html = renderAdf(doc, { editable: true, title: "T" });
  assert.deepEqual(
    [...html.matchAll(/<(\w+) data-block="(\d)"/g)].map((m) => `${m[1]}${m[2]}`),
    ["h10", "ul1", "p2"],
  );
  assert.deepEqual([...html.matchAll(/data-task="(\d)"( checked)?/g)].map((m) => m[0]), [
    'data-task="0"',
    'data-task="1" checked',
  ]);
  assert.deepEqual([...html.matchAll(/data-status="(\d)"[^>]*>(\w)</g)].map((m) => m[1] + m[2]), ["0A", "1B", "2C"]);
  assert.doesNotMatch(renderAdf(doc), /data-|tabindex/);
  assert.match(renderAdf(doc), /checkbox" disabled/);
});

test("changes only the node that is named, in a copy", () => {
  const before = JSON.stringify(doc);
  const ticked = editAdf(doc, { type: "task", revision: 1, index: 0, done: true })!;
  assert.equal(ticked.content![1].content![0].attrs!.state, "DONE");
  const changed = editAdf(doc, { type: "status", id: 1, revision: 1, index: 1, text: "New", color: "green" })!;
  assert.deepEqual(changed.content![1].content![0].content![0].attrs, { text: "New", color: "green" });
  assert.equal(JSON.stringify(doc), before);
});

test("refuses a missing node, no change, and a colour that ADF does not name", () => {
  const of = (index: number, text: string, color: string) =>
    editAdf(doc, { type: "status", id: 1, revision: 1, index, text, color });
  assert.equal(editAdf(doc, { type: "task", revision: 1, index: 2, done: true }), undefined);
  assert.equal(editAdf(doc, { type: "task", revision: 1, index: 0, done: false }), undefined);
  assert.equal(of(0, "A", "blue"), undefined);
  assert.equal(of(0, "A", "orange"), undefined);
  assert.equal(of(0, "A", "#ff0000"), undefined);
  assert.ok(of(2, "D", "#ff0000"), "a document's own colour may stay");
});

test("accepts only well-formed messages", () => {
  const base = { id: 1, revision: 1, index: 0 };
  for (const good of [
    { revision: 1, index: 0, type: "task", done: false },
    { ...base, type: "status", text: "x", color: "red" },
    { revision: 1, index: 0, type: "source" },
    { ...base, type: "block", source: "" },
  ]) {
    assert.deepEqual(parseRequest(good), good);
  }
  for (const bad of [
    "ready",
    null,
    { ...base, type: "other" },
    { ...base, type: "block", source: "a", id: undefined },
    { ...base, type: "status", text: "x", color: "red", id: "1" },
    { ...base, type: "task", done: "yes" },
    { ...base, type: "source", index: -1 },
    { ...base, type: "source", index: 1.5 },
    { ...base, type: "source", index: "0" },
    { ...base, type: "source", revision: undefined },
    { ...base, type: "status", text: " ", color: "red" },
    { ...base, type: "status", text: "a\nb", color: "red" },
    { ...base, type: "status", text: "x".repeat(256), color: "red" },
    { ...base, type: "status", text: "x", color: 1 },
    { ...base, type: "block", source: 1 },
    { ...base, type: "block", source: "a\0" },
    { ...base, type: "block", source: "x".repeat(1_000_001) },
  ]) {
    assert.equal(parseRequest(bad), undefined, JSON.stringify(bad)?.slice(0, 80));
  }
});

test("lets an edit change its own block only", () => {
  const of = (...texts: string[]): AdfNode => ({ type: "doc", content: texts.map((t) => status(t)) });
  const before = of("a", "b", "c", "c");
  assert.ok(onlyBlockChanged(before, of("a", "B", "c", "c"), 1));
  assert.ok(onlyBlockChanged(before, of("a", "x", "y", "c", "c"), 1), "split");
  assert.ok(onlyBlockChanged(before, of("a", "c", "c"), 1), "gone");
  assert.ok(!onlyBlockChanged(before, of("a", "all"), 1), "swallows what follows");
  assert.ok(!onlyBlockChanged(before, of("a", "all", "c"), 1), "swallows one of two alike");
  assert.ok(!onlyBlockChanged(before, of("ab", "c", "c"), 1), "joins the block before");
});

test("trusts block lines only when they fit the document", () => {
  const map = [{ startLine: 1, endLine: 1 }, { startLine: 3, endLine: 4 }];
  assert.deepEqual(blockLines(map, 1, 2, 4), map[1]);
  assert.equal(blockLines(map, 2, 2, 4), undefined);
  assert.equal(blockLines(map, 0, 3, 4), undefined);
  assert.equal(blockLines(map, 1, 2, 3), undefined);
  assert.equal(blockLines([map[0], { startLine: 1, endLine: 2 }], 0, 2, 4), undefined);
});

test("gives a block's new source the document's line endings", () => {
  assert.equal(blockSource("a\r\nb\rc\n\n", "\r\n"), "a\r\nb\r\nc");
  assert.equal(blockSource("a\nb\n", "\n"), "a\nb");
});

test("replaces only what differs, without splitting a CRLF or a pair", () => {
  const cases = [
    ["- [ ] a", "- [x] a", "x"],
    ["a\r\nb", "a\nb", "\n"],
    ["a\nb", "a\r\nb", "\r\n"],
    ["a\r\n\r\nb", "a\r\nb", ""],
    ["x😀y", "x😁y", "😁"],
    ["aaa", "aaaa", "a"],
    ["same", "same", ""],
  ];
  for (const [before, after, text] of cases) {
    const change = changedRange(before, after);
    assert.equal(before.slice(0, change.start) + change.text + before.slice(change.end), after);
    assert.equal(change.text, text, JSON.stringify([before, after]));
  }
});

test("refuses a lossy splice, a full rewrite, and a report it cannot read", () => {
  const report = (full: boolean, lossy: boolean) =>
    `splice: merged=1 rendered=0 added_or_removed=0 full_rewrite=${full} lossy=${lossy}\n`;
  assert.equal(spliceRefusal(report(false, false)), undefined);
  assert.equal(spliceRefusal("warning: x\n" + report(false, false)), undefined);
  assert.match(spliceRefusal(report(false, true))!, /exactly/);
  assert.match(spliceRefusal(report(true, false))!, /whole/);
  assert.match(spliceRefusal("")!, /did not say/);
});

test("knows an older jiraiya by its complaint", () => {
  const run = (exitCode: number, stderr: string) => lacksSourceMap({ exitCode, stdout: "", stderr });
  assert.ok(run(2, "error: unexpected argument '--source-map' found\n"));
  assert.ok(!run(1, "Error: line 1: bad\n"));
  assert.ok(!run(0, ""));
});
