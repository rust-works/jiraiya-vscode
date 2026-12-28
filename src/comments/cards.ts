// What the pages of the preview and the WYSIWYG editor are told of comments.
// It has no dependency on VS Code, so it can be tested on its own.
import { describePlace, Group, groupOf, isResolved, StoredComment, StoredThread } from "./model";

export interface Card {
  id: string;
  group: Group;
  resolved: boolean;
  /** Where it stands, in words. */
  place: string;
  /** The words it was made on, when `place` does not say them. */
  quote: string;
  comments: { author: string; time: string; label: string }[];
}

/** The messages about comments, which are the same for both pages. */
export type ToCards =
  | { type: "threads"; cards: Card[] }
  /** The bodies of one thread's comments, as HTML that `renderAdf` made. */
  | { type: "thread"; id: string; bodies: string[] }
  | { type: "reveal"; id: string };

export const labelOf = (c: StoredComment) =>
  [(c.version ?? 1) > 1 ? "edited" : "", c.on_confluence ? "" : "no longer on Confluence"].filter(Boolean).join(", ");

export function cardOf(thread: StoredThread, name: (c: StoredComment) => string): Card {
  return {
    id: thread.id,
    group: groupOf(thread),
    resolved: isResolved(thread),
    place: describePlace(thread),
    quote: groupOf(thread) === "text" && thread.placement?.state !== "text_changed" ? (thread.quote ?? "") : "",
    comments: [thread, ...thread.replies].map((c) => ({ author: name(c), time: c.created_at, label: labelOf(c) })),
  };
}

/** The ID in a page's request for a thread's bodies. */
export function parseThreadRequest(message: unknown): string | undefined {
  if (typeof message !== "object" || message === null) return undefined;
  const { type, id } = message as Record<string, unknown>;
  return type === "thread" && typeof id === "string" ? id : undefined;
}
