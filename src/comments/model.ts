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

/** Whether `text` names a Confluence page, whose comments could be stored. */
export function namesPage(text: string): boolean {
  const lines = splitLines(text);
  const fm = frontmatter(lines);
  return !!fm && lines.slice(fm.open + 1, fm.close).some((l) => /^page_id:\s*['"]?\d/.test(l));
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

export interface Span {
  startLine: number;
  startCharacter: number;
  endLine: number;
  endCharacter: number;
}

/**
 * The lines of a placed comment, counted from 0. jiraiya gives those of a whole
 * list or table, so they are narrowed to the words when these can be only one
 * thing: they stand there once, also with the formatting taken out.
 */
export function spanOf(position: Position, lines: readonly string[]): Span {
  const last = Math.max(0, lines.length - 1);
  const start = Math.min(Math.max(position.start_line - 1, 0), last);
  const end = Math.min(Math.max(position.end_line - 1, start), last);
  const whole = { startLine: start, startCharacter: 0, endLine: end, endCharacter: (lines[end] ?? "").length };
  const { text } = position;
  if (!text.trim() || text.includes("\n")) return whole;
  const block = lines.slice(start, end + 1);
  const plain = (s: string) => s.replace(/[*_~`\\[\]]/g, "");
  if (count(block.join("\n"), text) !== 1 || count(plain(block.join("\n")), plain(text)) !== 1) return whole;
  const line = block.findIndex((l) => l.includes(text));
  const at = block[line].indexOf(text);
  return { startLine: start + line, startCharacter: at, endLine: start + line, endCharacter: at + text.length };
}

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
