// The editing the preview offers: what can be changed, how a change is made to
// the ADF or the text, and whether a message from the webview may be obeyed.
// It has no dependency on VS Code, so it can be tested on its own.
import type { AdfNode } from "./render";

/** The colours ADF names for a status. */
export const STATUS_COLORS = ["neutral", "purple", "blue", "red", "yellow", "green"];

const MAX_STATUS_TEXT = 255;
const MAX_SOURCE = 1_000_000;

/** The lines a top-level block was read from, counted from 1, both included. */
export interface SourceLines {
  startLine: number;
  endLine: number;
}

/**
 * The task items and statuses of a document, in document order. The renderer
 * numbers them by this, and an edit finds them again by the same number.
 */
export function editTargets(doc: AdfNode): { tasks: AdfNode[]; statuses: AdfNode[] } {
  const tasks: AdfNode[] = [];
  const statuses: AdfNode[] = [];
  const visit = (node: AdfNode) => {
    if (node.type === "taskItem" || node.type === "blockTaskItem") tasks.push(node);
    if (node.type === "status") statuses.push(node);
    node.content?.forEach(visit);
  };
  visit(doc);
  return { tasks, statuses };
}

/** What the webview may ask for. `revision` names the rendering it saw. */
export type Request =
  | { type: "task"; revision: number; index: number; done: boolean }
  | { type: "status"; id: number; revision: number; index: number; text: string; color: string }
  | { type: "source"; revision: number; index: number }
  | { type: "block"; id: number; revision: number; index: number; source: string };

const isIndex = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** Checks the shape of a message. Whether its index exists is checked later. */
export function parseRequest(message: unknown): Request | undefined {
  if (typeof message !== "object" || message === null) return undefined;
  const { type, id, revision, index, done, text, color, source } = message as Record<string, unknown>;
  if (!isIndex(revision) || !isIndex(index)) return undefined;
  switch (type) {
    case "task":
      return typeof done === "boolean" ? { type, revision, index, done } : undefined;
    case "status":
      return isIndex(id) &&
        typeof text === "string" &&
        text.trim() !== "" &&
        text.length <= MAX_STATUS_TEXT &&
        !/[\u0000-\u001f\u007f\u2028\u2029]/.test(text) &&
        typeof color === "string"
        ? { type, id, revision, index, text, color }
        : undefined;
    case "source":
      return { type, revision, index };
    case "block":
      return isIndex(id) && typeof source === "string" && source.length <= MAX_SOURCE && !source.includes("\0")
        ? { type, id, revision, index, source }
        : undefined;
    default:
      return undefined;
  }
}

/**
 * A copy of `doc` with the task or status changed, or undefined when there is
 * no such node, the colour is not allowed, or nothing would change.
 */
export function editAdf(
  doc: AdfNode,
  request: Extract<Request, { type: "task" | "status" }>,
): AdfNode | undefined {
  const copy = structuredClone(doc);
  const { tasks, statuses } = editTargets(copy);
  const node = (request.type === "task" ? tasks : statuses)[request.index];
  if (!node) return undefined;
  const attrs = (node.attrs ??= {});
  if (request.type === "task") {
    const state = request.done ? "DONE" : "TODO";
    if (attrs.state === state) return undefined;
    attrs.state = state;
  } else {
    // A colour of the document's own may stay, but cannot be brought in.
    if (request.color !== attrs.color && !STATUS_COLORS.includes(request.color)) return undefined;
    if (request.text === attrs.text && request.color === attrs.color) return undefined;
    attrs.text = request.text;
    attrs.color = request.color;
  }
  return copy;
}

/**
 * The lines of block `index`, if the map can be trusted for it: one entry for
 * each block, in the document, and not shared with a neighbour.
 */
export function blockLines(
  map: readonly SourceLines[],
  index: number,
  blocks: number,
  lineCount: number,
): SourceLines | undefined {
  const at = map[index];
  if (map.length !== blocks || !at) return undefined;
  const { startLine, endLine } = at;
  if (!Number.isInteger(startLine) || !Number.isInteger(endLine)) return undefined;
  if (startLine < 1 || endLine < startLine || endLine > lineCount) return undefined;
  if (map[index - 1] && map[index - 1].endLine >= startLine) return undefined;
  if (map[index + 1] && map[index + 1].startLine <= endLine) return undefined;
  return at;
}

/**
 * Whether every block of `before` but number `index` is in `after` as it was.
 * That one may have become several, or none.
 */
export function onlyBlockChanged(before: AdfNode, after: AdfNode, index: number): boolean {
  const old = (before.content ?? []).map((n) => JSON.stringify(n));
  const next = (after.content ?? []).map((n) => JSON.stringify(n));
  const rest = old.length - index - 1;
  return (
    next.length >= index + rest &&
    old.slice(0, index).every((n, i) => n === next[i]) &&
    old.slice(index + 1).every((n, i) => n === next[next.length - rest + i])
  );
}

/** The text of the webview, with the document's line endings and none at the end. */
export function blockSource(source: string, eol: string): string {
  return source.replace(/\r\n?/g, "\n").replace(/\n+$/, "").replaceAll("\n", eol);
}

/**
 * The smallest single replacement that turns `before` into `after`. Neither end
 * falls inside a CRLF or a surrogate pair.
 */
export function changedRange(before: string, after: string): { start: number; end: number; text: string } {
  const limit = Math.min(before.length, after.length);
  let start = 0;
  while (start < limit && before[start] === after[start]) start++;
  let tail = 0;
  while (tail < limit - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  const splits = (s: string, at: number) =>
    (s[at - 1] === "\r" && s[at] === "\n") || /^[\ud800-\udbff][\udc00-\udfff]$/.test(s.slice(at - 1, at + 1));
  while (start > 0 && (splits(before, start) || splits(after, start))) start--;
  while (tail > 0 && (splits(before, before.length - tail) || splits(after, after.length - tail))) tail--;
  return { start, end: before.length - tail, text: after.slice(start, after.length - tail) };
}

/**
 * Why the result of `convert splice` must not be used, or undefined when it may.
 * A report that cannot be read is a reason.
 */
export function spliceRefusal(stderr: string): string | undefined {
  const report = /^splice: .*\bfull_rewrite=(true|false) lossy=(true|false)\s*$/m.exec(stderr);
  if (!report) return "jiraiya did not say what it rewrote.";
  if (report[2] === "true") return "JFM cannot say the changed document exactly.";
  if (report[1] === "true") return "It would rewrite the whole document.";
  return undefined;
}
