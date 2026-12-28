import { strict as assert } from "node:assert";
import { test } from "node:test";
import { bodyHtml } from "../../src/comments/body";
import type { StoredThread } from "../../src/comments/model";
import { carried, placeThreads, withThreads } from "../../src/comments/place";
import { AdfNode, renderAdf } from "../../src/render";

const jiraiya = process.env.JFM_TEST_JIRAIYA ?? "jiraiya";
const t = (text: string, ...marks: AdfNode["marks"] & object): AdfNode => ({ type: "text", text, ...(marks.length ? { marks } : {}) });
const p = (...content: AdfNode[]): AdfNode => ({ type: "paragraph", content });
const doc = (...content: AdfNode[]): AdfNode => ({ type: "doc", content });
const comment = (id: string) => ({ type: "annotation", attrs: { id, annotationType: "inlineComment" } });
const status: AdfNode = { type: "status", attrs: { text: "DONE", color: "green" } };
/** One line for each block. */
const map = (adf: AdfNode) => adf.content!.map((_, i) => ({ startLine: i + 1, endLine: i + 1 }));
const thread = (id: string, text: string, from: number, more: { to?: number; reason?: string; status?: string; state?: string } = {}): StoredThread => ({
  id, kind: "inline", author_id: "a", created_at: "", version: 1, body: "", status: more.status ?? "open", on_confluence: true, gone_since: null,
  deleted_by_jiraiya: false, page_version: 1, quote: text, replies: [],
  placement: { state: more.state ?? "on_this_text", reason: more.reason ?? "text", position: { start_line: from, end_line: more.to ?? from, text } },
});
const at = (adf: AdfNode, ...threads: StoredThread[]) => {
  const { stretches, beside } = placeThreads(adf, map(adf), threads);
  return [...stretches.map((s) => `${s.block}:${s.from}-${s.to} ${s.threads}${s.resolved ? " resolved" : ""}`), ...beside.map((b) => `beside ${b.index} ${b.threads}`)];
};

test("a comment is put on its words, also across formatting and blocks", () => {
  assert.deepEqual(at(doc(p(t("one ")), p(t("two "), t("three", { type: "strong" }), t(" four"))), thread("1", "two three", 2)), ["1:0-9 1"]);
  // A status counts as 1, and its words are read too.
  assert.deepEqual(at(doc(p(t("it is "), status, t(" now"))), thread("1", "is DONE now", 1)), ["0:3-11 1"]);
  const list: AdfNode = { type: "bulletList", content: ["a b", "c d"].map((s) => ({ type: "listItem", content: [p(t(s))] })) };
  assert.deepEqual(at(doc(list), thread("1", "b\nc", 1)), ["0,0,0:2-3 1", "0,1,0:0-1 1"]);
  assert.deepEqual(at(doc(p(t("a 👍 b"))), thread("1", "b", 1)), ["0:5-6 1"]);
  assert.deepEqual(at(doc(p(t("end")), p(t("start"))), thread("1", "end\nstart", 1, { to: 2 })), ["0:0-3 1", "1:0-5 1"]);
});

test("a comment whose words are not known for sure goes beside its block", () => {
  assert.deepEqual(at(doc(p(t("two or two"))), thread("1", "two", 1)), ["beside 0 1"]);
  assert.deepEqual(at(doc(p(t("aaa"))), thread("1", "aa", 1)), ["beside 0 1"]);
  assert.deepEqual(at(doc(p(t("other"))), thread("1", "gone", 1), thread("2", "", 1)), ["beside 0 1,2"]);
  assert.deepEqual(at(doc(p(t("two"))), thread("1", "two", 1, { state: "uncertain" })), []);
  // Highlights tell them apart.
  const marked = doc(p(t("two or "), t("t", comment("m")), t("wo", { type: "em" }, comment("m"))));
  assert.deepEqual(at(marked, thread("1", "two", 1, { reason: "marker" })), ["0:7-10 1"]);
  assert.deepEqual(at(marked, thread("1", "two", 1)), ["beside 0 1"]);
  // A map that does not fit the page is not used.
  assert.deepEqual(placeThreads(marked, [], [thread("1", "two", 1)]), { stretches: [], beside: [] });
});

test("overlapping comments are divided, and each part names all of its own", () => {
  const page = doc(p(t("one two three")));
  assert.deepEqual(at(page, thread("1", "one two", 1), thread("2", "two three", 1, { status: "resolved" })), [
    "0:0-4 1", "0:4-7 1,2", "0:7-13 2 resolved",
  ]);
});

test("the preview draws them without changing what is there", () => {
  const page = doc(p(t("one "), t("two three", { type: "strong" }), status), { type: "codeBlock", content: [t("let x")] });
  const before = JSON.stringify(page);
  const places = placeThreads(page, map(page), [thread("1", "two", 1), thread("2", "DONE", 1), thread("3", "x", 2), thread('"><b>', "one", 1)]);
  const html = renderAdf(page, { places });
  assert.equal(JSON.stringify(page), before);
  assert.match(html, /<span class="thread" data-thread="1"[^>]*><strong>two<\/strong><\/span><strong> three<\/strong>/);
  assert.match(html, /data-thread="2"[^>]*><span class="status/);
  assert.match(html, /<button[^>]* data-thread="3"[^>]*><\/button><pre/);
  assert.ok(!html.includes('"><b>'));
  // Its text is the page's, whether or not there are comments.
  const words = (s: string) => s.replace(/<[^>]*>/g, "");
  assert.equal(words(html), words(renderAdf(page)));
  assert.equal(withThreads(page, []), page);
});

test("comments keep their lines while the text around them is typed in", () => {
  const lines = (then: string, now: string, from: number, to = from) => {
    const { start_line, end_line } = carried([thread("1", "x", from, { to })], then, now)[0].placement!.position!;
    return [start_line, end_line];
  };
  assert.deepEqual(lines("a\n\nb\n\nc", "a\n\nnew\n\nb\n\nc", 5), [7, 7]);
  assert.deepEqual(lines("a\n\nb\n\nc", "a\n\nnew\n\nb\n\nc", 1), [1, 1]);
  assert.deepEqual(lines("a\n\nb\n\nc", "a\n\nnew\n\nb\n\nc", 3), [5, 5]);
  assert.deepEqual(lines("a\n\nb\n\nc", "b\n\nc", 5), [3, 3]);
  assert.deepEqual(lines("a\n\nbb\n\nc", "a\n\nb!b\n\nc", 3), [3, 3]);
});

test("a comment's body is drawn safely, and loads nothing", async () => {
  const signal = new AbortController().signal;
  const html = await bodyHtml(jiraiya, "**Bold** <img src=x> ![pic](https://example.com/a.png)", signal);
  assert.doesNotMatch(html, /<img/);
  // With no jiraiya, as with one, its words are there.
  const plain = await bodyHtml("/no/such/jiraiya", "**Bold** <script>", signal);
  assert.equal(plain, "<p>**Bold** &lt;script&gt;</p>");
  assert.match(await bodyHtml(jiraiya, null, signal), /not stored/);
});
