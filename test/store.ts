// A made-up store of comments, in the format of jiraiya's ADR-0014.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const PAGE = `---
type: confluence
instance: https://example.atlassian.net
page_id: '4242'
title: Plan
space_key: ENG
version: 3
---

# Plan

The first release is due at the end of March and covers the basic features only.

- Write the guide for new users
- Record the demo for the team page
- Announce it on the front page

The last paragraph closes the page and says nothing of interest.
`;

export const canStore = (jiraiya: string) =>
  spawnSync(jiraiya, ["confluence", "comment", "stored", "--help"]).status === 0;

type Json = Record<string, unknown>;

const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]))
      : value;

const MARKED = ["end of March", "the demo"];

interface Node {
  type: string;
  text?: string;
  marks?: Json[];
  content?: Node[];
}

/** Puts the highlights in `node`, as Confluence does, and gives its text as jiraiya reads it. */
function mark(node: Node): string {
  if (node.type === "text") return node.text ?? "";
  node.content = node.content?.flatMap((child) => {
    const quote = MARKED.find((q) => child.text?.includes(q));
    if (!quote) return [child];
    const at = child.text!.indexOf(quote);
    const bit = (text: string, marks?: Json[]): Node => ({ type: "text", text, ...(marks && { marks }) });
    const annotation = { type: "annotation", attrs: { id: `m-${quote}`, annotationType: "inlineComment" } };
    return [bit(child.text!.slice(0, at)), bit(quote, [annotation]), bit(child.text!.slice(at + quote.length))].filter((n) => n.text);
  });
  const text = (node.content ?? []).map(mark).join("");
  return text.endsWith("\n") ? text : `${text}\n`;
}

/** What writes facts on page `id` into the store at `root`. */
function writer(root: string, id: string): (fact: Json) => void {
  const folder = join(root, "example.atlassian.net", id);
  for (const f of ["facts", "texts"]) mkdirSync(join(folder, f), { recursive: true, mode: 0o700 });
  return (fact) => {
    const bytes = JSON.stringify(sorted({ format: 1, ...fact }));
    const name = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(join(folder, fact.kind === "page_text" ? "texts" : "facts", `${name}.json`), bytes, { mode: 0o600 });
  };
}

const said = (text: string) => ({ type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

/** Open comments on each of `quotes`, made on `text` as page `id`. */
export function writeComments(root: string, jiraiya: string, id: string, text: string, quotes: string[]): void {
  const put = writer(root, id);
  const run = spawnSync(jiraiya, ["convert", "to-adf"], { input: text, encoding: "utf8", maxBuffer: 1e9 });
  const adf = JSON.parse(run.stdout) as Node;
  const all = mark(adf);
  const when = "2026-01-02T03:00:00.000Z";
  put({ kind: "page", content_type: "page" });
  put({ kind: "page_version", number: 3, created_at: when, author_id: "a1", message: "", minor_edit: false });
  put({ kind: "page_text", version: 3, is_final: false, adf });
  quotes.forEach((quote, n) => {
    const comment_id = String(1000 + n);
    const start = all.indexOf(quote);
    const end = start + quote.length;
    const anchor = { marker_ref: `m-${n}`, quote, before: all.slice(Math.max(0, start - 80), start), after: all.slice(end, end + 80), text_version: 3 };
    put({ kind: "comment", comment_id, comment_kind: "inline", author_id: "a1", created_at: when, page_version: 3, original_selection: quote, anchor });
    put({ kind: "comment_version", comment_id, number: 1, author_id: "a1", created_at: when, body_adf: said(`On ${quote}`) });
    put({ kind: "resolution", comment_id, status: "open", observed_at: when });
  });
}

export function writeStore(root: string, jiraiya: string): void {
  const put = writer(root, "4242");
  const at = (minute: number) => `2026-01-02T03:${String(minute).padStart(2, "0")}:00.000Z`;
  const adf = JSON.parse(spawnSync(jiraiya, ["convert", "to-adf"], { input: PAGE, encoding: "utf8" }).stdout) as Node;

  const text = mark(adf);

  put({ kind: "page", content_type: "page" });
  put({ kind: "page_version", number: 3, created_at: at(0), author_id: "a1", message: "", minor_edit: false });
  put({ kind: "page_text", version: 3, is_final: false, adf });

  const comment = (id: string, minute: number, text: string, more: Json = {}, status = "open") => {
    put({ kind: "comment", comment_id: id, comment_kind: "footer", author_id: "a1", created_at: at(minute), page_version: 3, ...more });
    put({ kind: "comment_version", comment_id: id, number: 1, author_id: "a1", created_at: at(minute), body_adf: said(text) });
    if (!more.parent_id) put({ kind: "resolution", comment_id: id, status, observed_at: at(50) });
  };
  const on = (quote: string): Json => {
    const start = text.indexOf(quote);
    const [before, after] = start < 0 ? ["Before it, ", ", after it"] : [text.slice(0, start), text.slice(start + quote.length).trimEnd()];
    const anchor = { marker_ref: `m-${quote}`, quote, before: before.slice(-80), after: after.slice(0, 80), text_version: 3 };
    return { comment_kind: "inline", original_selection: quote, anchor };
  };
  comment("101", 1, "Is this still right?", on(MARKED[0]));
  comment("102", 2, "Yes, it is.", { comment_kind: "inline", parent_id: "101", author_id: "a2" });
  comment("103", 3, "Done", on(MARKED[1]), "resolved");
  comment("104", 4, "Nice page overall");
  comment("105", 5, "On words that are not here", on("a paragraph since removed"));
  comment("106", 6, "Gone now");
  put({ kind: "listing", comment_id: "106", listed: false, observed_at: at(51) });
}
