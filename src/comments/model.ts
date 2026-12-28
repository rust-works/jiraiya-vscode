// What `jiraiya confluence comment stored` says, and how it is put into words.
// It has no dependency on VS Code, so it can be tested on its own.
import { frontmatter, splitLines } from "../diagnostics";

export interface StoredComment {
  id: string;
  author_id: string;
  created_at: string;
  /** The version of the comment's own text. */
  version: number | null;
  body: string | null;
  status: string | null;
  on_confluence: boolean;
  gone_since: string | null;
  deleted_by_jiraiya: boolean;
  /** The version of the page it was made on. */
  page_version: number | null;
  quote: string | null;
  /** Known only from files committed to the repository, which anyone there can write. */
  shared_only?: boolean;
  shared_text?: boolean;
  shared_status?: boolean;
}

export interface Position {
  /** Lines of the top-level blocks it is in, counted from 1. */
  start_line: number;
  end_line: number;
  text: string;
}

export interface StoredThread extends StoredComment {
  kind: string;
  placement: { state: string; reason: string; position: Position | null } | null;
  replies: StoredComment[];
}

export interface Stored {
  synced: boolean;
  unreadable: number;
  threads: StoredThread[];
}

/** Reads the output of `comment stored`. A later format is refused, not guessed at. */
export function parseStored(json: string): Stored {
  const data = JSON.parse(json) as { format?: unknown; synced?: unknown; unreadable_files?: unknown; threads?: unknown };
  if (data.format !== 1 || !Array.isArray(data.threads)) {
    throw new Error("this jiraiya stores comments in a way that this version of the extension cannot read");
  }
  return {
    synced: data.synced === true,
    unreadable: typeof data.unreadable_files === "number" ? data.unreadable_files : 0,
    threads: data.threads as StoredThread[],
  };
}

/** The ID of the Confluence page that `text` is of, whose comments could be stored. */
export function pageId(text: string): string | undefined {
  const lines = splitLines(text);
  const fm = frontmatter(lines);
  if (!fm) return undefined;
  return lines.slice(fm.open + 1, fm.close).map((l) => /^page_id:\s*['"]?(\d+)/.exec(l)?.[1]).find(Boolean);
}

export type Group = "text" | "page" | "unplaced" | "gone";

export const GROUPS: readonly [Group, string][] = [
  ["text", "On the text"],
  ["page", "On the whole page"],
  ["unplaced", "Not placed in this version"],
  ["gone", "No longer on Confluence"],
];

export function groupOf(thread: StoredThread): Group {
  if (!thread.on_confluence) return "gone";
  const { state, position } = thread.placement ?? {};
  if (state === "whole_page") return "page";
  // An uncertain place is not shown as if it were one, even when there is a position.
  return position && (state === "on_this_text" || state === "text_changed") ? "text" : "unplaced";
}

/**
 * The threads to show in the text, open ones first: VS Code slows down with
 * more than a few hundred. The others can still be opened from the list.
 */
export function inText(threads: readonly StoredThread[], max: number): Set<string> {
  const placed = threads.filter((t) => groupOf(t) === "text");
  const open = placed.filter((t) => !isResolved(t));
  return new Set([...open, ...placed.filter(isResolved)].slice(0, max).map((t) => t.id));
}

export interface Span {
  startLine: number;
  startCharacter: number;
  endLine: number;
  endCharacter: number;
}

/**
 * The lines of a placed comment, counted from 0. jiraiya gives those of a whole
 * list or table, so they are narrowed to the words when these can be only one
 * thing: they bear a comment's highlight, which `marked` says this one was
 * found by, or they stand there once, also with the formatting taken out.
 */
export function spanOf(position: Position, lines: readonly string[], marked = false): Span {
  const last = Math.max(0, lines.length - 1);
  const start = Math.min(Math.max(position.start_line - 1, 0), last);
  const end = Math.min(Math.max(position.end_line - 1, start), last);
  const whole = { startLine: start, startCharacter: 0, endLine: end, endCharacter: (lines[end] ?? "").length };
  const { text } = position;
  const highlight = marked && highlighted(lines.slice(start, end + 1).join("\n"), text);
  if (highlight) {
    const point = (offset: number) => {
      const before = lines.slice(start, end + 1).join("\n").slice(0, offset).split("\n");
      return [start + before.length - 1, before[before.length - 1].length];
    };
    const [[startLine, startCharacter], [endLine, endCharacter]] = highlight.map(point);
    return { startLine, startCharacter, endLine, endCharacter };
  }
  if (!text.trim() || text.includes("\n")) return whole;
  const block = lines.slice(start, end + 1);
  const plain = (s: string) => s.replace(/[*_~`\\[\]]/g, "");
  if (count(block.join("\n"), text) !== 1 || count(plain(block.join("\n")), plain(text)) !== 1) return whole;
  const line = block.findIndex((l) => l.includes(text));
  const at = block[line].indexOf(text);
  return { startLine: start + line, startCharacter: at, endLine: start + line, endCharacter: at + text.length };
}

export interface Change {
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  text: string;
}

/** Where `span` is after `change`, which moves what follows it. */
export function moved(span: Span, { range: { start, end }, text }: Change): Span {
  const added = text.split(/\r\n|\r|\n/);
  const last = added[added.length - 1].length;
  const point = (line: number, character: number): [number, number] => {
    if (line < end.line || (line === end.line && character < end.character)) return [line, character];
    const to = start.line + added.length - 1;
    if (line > end.line) return [line - end.line + to, character];
    return [to, character - end.character + last + (added.length === 1 ? start.character : 0)];
  };
  const [startLine, startCharacter] = point(span.startLine, span.startCharacter);
  const [endLine, endCharacter] = point(span.endLine, span.endCharacter);
  return { startLine, startCharacter, endLine, endCharacter };
}

/**
 * Where in `source` the highlights saying `text` are. jiraiya does not tell
 * whose highlight is whose, so of several that say the same, it is all of them.
 */
function highlighted(source: string, text: string): [number, number] | undefined {
  // An emoji is written as its name, so it cannot be compared.
  if (/\p{Extended_Pictographic}/u.test(text) || !letters(text)) return undefined;
  const marks = new Map<string, [number, number]>();
  for (const { 1: attrs, index } of source.matchAll(/\]\{([^}\n]*)\}/g)) {
    const ids = [...attrs.matchAll(/annotation-id="?([^"\s}]+)/g)].map((m) => m[1]);
    const open = ids.length ? opening(source, index) : -1;
    if (open < 0) continue;
    for (const id of ids) marks.set(id, [marks.get(id)?.[0] ?? open + 1, index]);
  }
  const same = [...marks.values()].filter(([from, to]) => letters(words(source.slice(from, to))) === letters(text));
  if (!same.length) return undefined;
  return [Math.min(...same.map(([from]) => from)), Math.max(...same.map(([, to]) => to))];
}

/** The `[` that the `]` at `close` belongs to. */
function opening(source: string, close: number): number {
  for (let i = close - 1, depth = 0; i >= 0; i--) {
    if (source[i - 1] === "\\") continue;
    if (source[i] === "]") depth++;
    else if (source[i] === "[" && depth-- === 0) return i;
  }
  return -1;
}

/** What is left of JFM without directives, attributes and addresses. */
const words = (source: string) =>
  source
    .replace(/^\s*:::.*$/gm, "")
    .replace(/\{[^}\n]*\}/g, "")
    .replace(/:[a-z]+(?=\[)/gi, "")
    .replace(/\]\([^)\n]*\)/g, "]");

const letters = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");

function count(text: string, words: string): number {
  let n = 0;
  if (!words) return n;
  // Overlapping ones too: either of them could be meant.
  for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + 1)) n++;
  return n;
}

export const isResolved = (c: StoredComment) => c.status === "resolved";

const shorten = (text: string, max: number) => {
  const line = text.replace(/\s+/g, " ").trim();
  const characters = [...line];
  return characters.length > max ? characters.slice(0, max - 1).join("") + "…" : line;
};

/** Where a thread stands in this text, in a few words. */
export function describePlace(thread: StoredThread): string {
  const quote = thread.quote ? `“${shorten(thread.quote, 80)}”` : "";
  const on = thread.page_version ? `made on v${thread.page_version}` : "";
  const parts: string[] = [];
  if (!thread.on_confluence) {
    parts.push(thread.deleted_by_jiraiya ? "Deleted by you" : "No longer on Confluence (deleted or hidden from you)");
    if (quote) parts.push(`was on ${quote}`);
  } else if (thread.placement?.state === "text_changed") {
    parts.push("Text changed", `was ${quote}`);
  } else if (groupOf(thread) === "page") {
    parts.push("On the whole page");
  } else if (thread.placement?.state === "not_in_this_version") {
    parts.push(`Not in this version${quote ? `: ${quote}` : ""}`);
  } else if (groupOf(thread) === "unplaced") {
    parts.push(quote ? `Place uncertain: ${quote}` : "Its place on the page is not known");
  }
  if (on) parts.push(on);
  if (isResolved(thread)) parts.push("resolved");
  if (thread.shared_only) parts.push("known only from this repository");
  else if (thread.shared_status || thread.shared_text) parts.push("updated from this repository");
  const text = parts.join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The first words of a comment, for a list. */
export function summary(comment: StoredComment): string {
  return comment.body === null ? "(text not stored)" : shorten(readable(comment.body).replace(/[*_~`]/g, ""), 80) || "(empty)";
}

/**
 * A comment's JFM as Markdown that VS Code can show. Directives are reduced to
 * their words, and an image to a link, so that showing a comment loads nothing.
 */
export function readable(body: string): string {
  return body
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/:mention\[([^\]]*)\](?:\{[^}\n]*\})?/g, (_, name: string) => `@${name.replace(/^@/, "")}`)
            .replace(/:(?:status|date|card)\[([^\]]*)\](?:\{[^}\n]*\})?/g, "$1")
            .replace(/^:::.*$/gm, "")
            .replace(/\[([^\]\n]*)\]\{[^}\n]*\}/g, "$1")
            // Last, so that nothing above can leave an image behind.
            .replace(/!+(?=\[)/g, ""),
    )
    .join("")
    .trim();
}

/** The accounts in `stored` that `known` has no name for, and that can be asked about. */
export function unnamed(stored: Stored, known: Readonly<Record<string, string>>): string[] {
  const ids = stored.threads.flatMap((t) => [t, ...t.replies]).map((c) => c.author_id);
  return [...new Set(ids)].filter((id) => /^[A-Za-z0-9][\w:-]*$/.test(id) && !Object.hasOwn(known, id)).slice(0, 100);
}

/** The names in the output of `user get`. Nothing else in it, such as an address, is kept. */
export function parseNames(json: string): Record<string, string> {
  const { users } = JSON.parse(json) as { users?: { account_id?: unknown; display_name?: unknown }[] };
  const names: Record<string, string> = {};
  for (const { account_id, display_name } of users ?? []) {
    if (typeof account_id === "string" && typeof display_name === "string" && display_name) names[account_id] = display_name;
  }
  return names;
}

/** What jiraiya added on stderr to a sync that worked, in a few words. */
export function describeNotes(stderr: string): string {
  const files = /^(\d+) new file\(s\) in /m.exec(stderr)?.[1];
  const shared = files ? `${files} new file${files === "1" ? "" : "s"} in this repository's .jiraiya folder, to be committed for others to read.` : "";
  return [shared, /^warning:/m.test(stderr) ? "jiraiya gave a warning." : ""].filter(Boolean).join(" ");
}

/** What a sync found, from its report. */
export function describeSync(json: string): string {
  const report = JSON.parse(json) as Record<string, unknown>;
  const size = (key: string) => (Array.isArray(report[key]) ? (report[key] as unknown[]).length : 0);
  const total = typeof report.comments === "number" ? report.comments : 0;
  const news = [
    [size("new_comments"), "new"],
    [size("edited_comments"), "edited"],
    [size("status_changes"), "resolved or reopened"],
    [size("no_longer_listed"), "no longer on Confluence"],
  ].filter(([n]) => n);
  return `${total} comment${total === 1 ? "" : "s"}${news.length ? `: ${news.map((n) => n.join(" ")).join(", ")}` : ", nothing new"}.`;
}
