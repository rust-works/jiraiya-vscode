// The messages between the WYSIWYG editor's page and the extension. Those from
// the page are untrusted: only what passes `parseMessage` is obeyed.
import type { ToCards } from "../comments/cards";
import type { Places } from "../comments/place";
import type { AdfNode } from "../render";
import type { Place } from "./cursor";

export type FromPage =
  | { type: "ready" }
  /** The page's whole document, changed from the text at `revision`. */
  | { type: "edit"; seq: number; revision: number; adf: AdfNode }
  | { type: "undo" | "redo" | "save" | "reload" }
  /** Sent after any `edit` that a `flush` caused. */
  | { type: "flushed" }
  /** The page as it is after a change, kept in case the editor is closed. */
  | { type: "draft"; revision: number; adf: AdfNode }
  /** The page holds nothing that the file does not. */
  | { type: "clean" }
  /** The cursor has moved, in the document as it is at `revision`. */
  | ({ type: "cursor"; revision: number } & Place)
  /** A comment thread is shown, and needs its text. */
  | { type: "thread"; id: string };

export type ToPage =
  | ToCards
  /** Where the comments are in the document at `revision`. */
  | ({ type: "places"; revision: number } & Places)
  | { type: "doc"; revision: number; adf: AdfNode; readOnly?: string; title?: string; subtitle?: string; images?: Record<string, string> }
  /** The text cannot be shown. */
  | { type: "failed"; reason: string }
  /** The answers to the `edit` numbered `seq`. */
  | { type: "applied"; seq: number; revision: number }
  | { type: "refused"; seq: number; reason: string }
  | { type: "flush" }
  /** Where the text editor's cursor is, in the document at `revision`. */
  | ({ type: "cursor"; revision: number } & Place);

const MAX_JSON = 20_000_000;
const MAX_DEPTH = 100;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

function isNode(value: unknown, depth: number): boolean {
  if (!isObject(value) || typeof value.type !== "string" || depth > MAX_DEPTH) return false;
  if (value.text !== undefined && typeof value.text !== "string") return false;
  if (value.attrs !== undefined && !isObject(value.attrs)) return false;
  if (value.marks !== undefined && !(Array.isArray(value.marks) && value.marks.every((m) => isNode(m, depth)))) {
    return false;
  }
  return (
    value.content === undefined ||
    (Array.isArray(value.content) && value.content.every((c) => isNode(c, depth + 1)))
  );
}

export function parseMessage(message: unknown): FromPage | undefined {
  if (!isObject(message)) return undefined;
  const { type, seq, revision, adf, id } = message;
  switch (type) {
    case "ready":
    case "undo":
    case "redo":
    case "save":
    case "reload":
    case "flushed":
    case "clean":
      return { type };
    case "thread":
      return typeof id === "string" ? { type, id } : undefined;
    case "cursor": {
      const { block, offset } = message;
      const path = Array.isArray(block) && block.length <= MAX_DEPTH && block.every(isCount);
      return path && isCount(revision) && isCount(offset)
        ? { type, revision, block: block as number[], offset }
        : undefined;
    }
    case "edit":
    case "draft": {
      if (!isCount(revision) || !isNode(adf, 0)) return undefined;
      const doc = adf as AdfNode;
      if (doc.type !== "doc" || !Array.isArray(doc.content) || JSON.stringify(doc).length > MAX_JSON) {
        return undefined;
      }
      if (type === "draft") return { type, revision, adf: doc };
      return isCount(seq) ? { type, seq, revision, adf: doc } : undefined;
    }
    default:
      return undefined;
  }
}
