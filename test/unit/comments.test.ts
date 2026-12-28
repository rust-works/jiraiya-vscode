import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import * as model from "../../src/comments/model";
import { place, runStored } from "../../src/convert";
import { canStore, PAGE, writeStore } from "../store";

const jiraiya = process.env.JFM_TEST_JIRAIYA ?? "jiraiya";
const skip = canStore(jiraiya) ? false : "this jiraiya has no `comment stored`; set JFM_TEST_JIRAIYA";

const thread = (more: Partial<model.StoredThread>): model.StoredThread => ({
  id: "1", kind: "inline", author_id: "a", created_at: "2026-01-02T03:04:05Z", version: 1, body: "x", status: "open",
  on_confluence: true, gone_since: null, deleted_by_jiraiya: false, page_version: 3, quote: "the words", replies: [],
  placement: { state: "on_this_text", reason: "marker", position: { start_line: 1, end_line: 1, text: "the words" } }, ...more,
});

test("stored comments are read, placed and grouped", { skip }, async () => {
  const root = mkdtempSync(join(tmpdir(), "jfm-store-"));
  const before = process.env.JIRAIYA_STORE_DIR;
  process.env.JIRAIYA_STORE_DIR = root;
  const read = async (text: string) => {
    const run = await runStored(jiraiya, text, undefined, new AbortController().signal);
    assert.equal(run.exitCode, 0, run.stderr);
    return model.parseStored(run.stdout);
  };
  try {
    assert.equal((await read(PAGE)).synced, false);
    writeStore(root, jiraiya);
    const stored = await read(PAGE);
    assert.equal(stored.unreadable, 0);
    assert.deepEqual(stored.threads.map((t) => [t.id, model.groupOf(t)]), [
      ["101", "text"], ["103", "text"], ["104", "page"], ["105", "unplaced"], ["106", "gone"],
    ]);
    assert.deepEqual(stored.threads[0].replies.map((r) => r.body), ["Yes, it is."]);
    const lines = PAGE.split("\n");
    const at = (t: model.StoredThread) => {
      const s = model.spanOf(t.placement!.position!, lines);
      return [s.startLine, lines[s.startLine].slice(s.startCharacter, s.endCharacter)];
    };
    assert.deepEqual(at(stored.threads[0]), [lines.findIndex((l) => l.includes("March")), "end of March"]);
    // The list is one block, narrowed to the item.
    assert.deepEqual(at(stored.threads[1]), [lines.findIndex((l) => l.includes("demo")), "the demo"]);
    assert.deepEqual(model.unnamed(stored, { a1: "Ann" }), ["a2"]);
  } finally {
    if (before === undefined) delete process.env.JIRAIYA_STORE_DIR;
    else process.env.JIRAIYA_STORE_DIR = before;
    rmSync(root, { recursive: true, force: true });
  }
});

test("a comment is put on its words only when they can be only one thing", () => {
  const span = (lines: string[], text: string) => {
    const s = model.spanOf({ start_line: 1, end_line: lines.length, text }, lines);
    return [s.startLine, s.startCharacter, s.endLine, s.endCharacter];
  };
  assert.deepEqual(span(["- one", "- two words"], "two"), [1, 2, 1, 5]);
  assert.deepEqual(span(["- two", "- two"], "two"), [0, 0, 1, 5]);
  assert.deepEqual(span(["- end of **March**", "- end of March"], "end of March"), [0, 0, 1, 14]);
  assert.deepEqual(span(["some **bold** words"], "bold words"), [0, 0, 0, 19]);
  // Lines beyond the text, after an edit, are not followed.
  assert.equal(model.spanOf({ start_line: 9, end_line: 12, text: "x" }, ["a"]).endLine, 0);
});

test("a highlight says which words are meant", () => {
  const span = (source: string, text: string) => {
    const lines = source.split("\n");
    const s = model.spanOf({ start_line: 1, end_line: lines.length, text }, lines, true);
    const before = (line: number, at: number) => lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0) + at;
    return source.slice(before(s.startLine, s.startCharacter), before(s.endLine, s.endCharacter));
  };
  const on = (text: string, ...ids: string[]) => `[${text}]{${ids.map((i) => `annotation-id="${i}"`).join(" ")} annotation-type=inlineComment}`;
  /** From the first word to the last, without the outer brackets. */
  const inside = (source: string) => source.slice(1, source.lastIndexOf("]"));
  // A repeated word, formatting, and a mention inside.
  assert.equal(span(`${on("banana", "a")} in \`banana\`, banana.`, "banana"), "banana");
  const bold = `${on("Intro with ", "a")}**${on("bold", "a")}**`;
  assert.equal(span(`${bold}, *italic*`, "Intro with bold"), inside(bold));
  const mention = `${on("ping ", "a")}:mention[@Ann]{id=1:2}${on(" now", "a")}`;
  assert.equal(span(`${mention} please`, "ping @Ann now"), inside(mention));
  // Two items of a list, and escapes.
  const items = `${on("fig", "a", "b")}\n- ${on("fig", "a")}`;
  assert.equal(span(`- one ${items} two\n- three`, "fig\nfig"), inside(items));
  assert.equal(span(on("Literal \\*not \\[x\\]\\*", "a") + " Literal", "Literal *not [x]*"), "Literal \\*not \\[x\\]\\*");
  // Two comments on the same words: either may be meant, so it is both.
  const both = `${on("aa", "a")}${on("aa", "b")}`;
  assert.equal(span(`x ${both} y`, "aa"), inside(both));
  // Not to be compared, or not there: the whole block.
  const emoji = `${on("so ", "a")}:smile:{text="😄"} ${on("x", "b")}`;
  assert.equal(span(emoji, "so 😄"), emoji);
  assert.equal(span(`${on("one", "a")} two two`, "two"), `${on("one", "a")} two two`);
});

test("an uncertain or lost comment is never put in the text", () => {
  const position = { start_line: 1, end_line: 1, text: "the words" };
  assert.equal(model.groupOf(thread({})), "text");
  assert.equal(model.groupOf(thread({ placement: { state: "uncertain", reason: "weak_context", position } })), "unplaced");
  assert.equal(model.groupOf(thread({ placement: { state: "some_new_state", reason: "x", position } })), "unplaced");
  assert.equal(model.groupOf(thread({ on_confluence: false })), "gone");
});

test("a thread moves with the text before it", () => {
  const at = { startLine: 5, startCharacter: 4, endLine: 5, endCharacter: 9 };
  const change = (l1: number, c1: number, l2: number, c2: number, text: string) => {
    const s = model.moved(at, { range: { start: { line: l1, character: c1 }, end: { line: l2, character: c2 } }, text });
    return [s.startLine, s.startCharacter, s.endLine, s.endCharacter];
  };
  assert.deepEqual(change(2, 0, 2, 0, "a\r\nb\n"), [7, 4, 7, 9]);
  assert.deepEqual(change(1, 3, 3, 0, ""), [3, 4, 3, 9]);
  assert.deepEqual(change(5, 0, 5, 2, "xyz"), [5, 5, 5, 10]);
  assert.deepEqual(change(5, 0, 5, 0, "one\n"), [6, 4, 6, 9]);
  assert.deepEqual(change(5, 6, 5, 6, "in"), [5, 4, 5, 11]);
  assert.deepEqual(change(6, 0, 7, 0, "after"), [5, 4, 5, 9]);
});

test("of very many, the open ones are shown in the text", () => {
  const many = ["1", "2", "3", "4"].map((id) => thread({ id, status: id === "1" ? "resolved" : "open" }));
  assert.deepEqual([...model.inText([...many, thread({ id: "5", on_confluence: false })], 3)], ["2", "3", "4"]);
  assert.deepEqual([...model.inText(many, 9)], ["2", "3", "4", "1"]);
});

test("a thread says where it stands", () => {
  assert.equal(model.describePlace(thread({})), "Made on v3");
  assert.equal(model.describePlace(thread({ status: "resolved" })), "Made on v3 · resolved");
  assert.equal(
    model.describePlace(thread({ placement: { state: "not_in_this_version", reason: "absent", position: null } })),
    "Not in this version: “the words” · made on v3",
  );
  assert.match(model.describePlace(thread({ on_confluence: false })), /^No longer on Confluence \(deleted or hidden from you\)/);
  assert.match(model.describePlace(thread({ on_confluence: false, deleted_by_jiraiya: true })), /^Deleted by you/);
  assert.match(model.describePlace(thread({ shared_only: true })), /known only from this repository/);
});

test("showing a comment loads nothing and reduces directives to words", () => {
  assert.equal(model.readable("See ![a](https://example.com/a.png)"), "See [a](https://example.com/a.png)");
  assert.equal(model.readable("!![a](https://example.com/a.png)"), "[a](https://example.com/a.png)");
  assert.equal(model.readable(":mention[@Ann]{id=1} by :date[2026-01-02], [so]{color=red}"), "@Ann by 2026-01-02, so");
  assert.equal(model.readable("`![a](b)` stays"), "`![a](b)` stays");
});

test("only a page's file has comments", () => {
  assert.ok(model.pageId(PAGE));
  assert.ok(model.pageId("---\ntype: confluence\npage_id: 12\n---\n"));
  assert.ok(!model.pageId("---\ntype: jira\nkey: A-1\n---\npage_id: 12\n"));
  assert.ok(!model.pageId("---\ntype: confluence\npage_id: ''\n---\n"));
});

test("another format is refused, and only names are kept of an account", () => {
  assert.throws(() => model.parseStored('{"format":2,"threads":[]}'), /cannot read/);
  const users = { users: [{ account_id: "a1", display_name: "Ann", email: "ann@example.com" }, { account_id: "a2", error: "x" }] };
  assert.deepEqual(model.parseNames(JSON.stringify(users)), { a1: "Ann" });
  const odd = { synced: true, unreadable: 0, threads: [thread({ author_id: "--profile=x" })] };
  assert.deepEqual(model.unnamed(odd, {}), []);
});

test("a sync says what is new", () => {
  assert.equal(model.describeSync('{"comments":0}'), "0 comments, nothing new.");
  assert.equal(model.describeSync('{"comments":3,"new_comments":[{},{}],"status_changes":[{}]}'), "3 comments: 2 new, 1 resolved or reopened.");
});

test("what jiraiya adds to a sync is put briefly", () => {
  assert.equal(model.describeNotes(""), "");
  assert.match(model.describeNotes("1 new file(s) in /r/.jiraiya/confluence/x, to be\ncommitted"), /^1 new file in this repository's \.jiraiya folder/);
  assert.equal(model.describeNotes("warning: `env` in x has no effect"), "jiraiya gave a warning.");
});

test("nothing in the workspace is run as jiraiya", () => {
  const env = { PATH: ["/usr/bin", "node_modules/.bin", "."].join(delimiter) };
  if (process.platform !== "win32") {
    assert.deepEqual(place("jiraiya", "/work", env), { cwd: "/work", env: { PATH: "/usr/bin" } });
  }
  assert.equal(place("./jiraiya", "/work", env).cwd, homedir());
  assert.equal(place("jiraiya", undefined, env).cwd, homedir());
});
