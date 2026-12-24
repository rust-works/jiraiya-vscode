// What the page sends, and when. It has no DOM, so it can be tested on its own.
//
// One edit is out at a time. Saving, undo and redo wait until what was typed
// before them has been answered. A draft goes with every change, so that the
// extension can keep what is typed if the editor is closed.
import type { AdfNode } from "../render";
import type { FromPage } from "./messages";

export type Action = "save" | "undo" | "redo" | "flushed";

export class Sync {
  revision = 0;
  readOnly = true;
  /** There is typing that has not been sent. */
  unsent = false;
  /** The last edit was refused, so the page says what the file does not. */
  refused = false;
  /** The file changed under the page, so nothing more may be written from it. */
  conflict = false;
  /** Undo or redo has been asked for, and the page waits for what it gives. */
  holding = false;
  private waiting: number | undefined;
  private sent = 0;
  private actions: Action[] = [];

  constructor(
    private readonly post: (message: FromPage) => void,
    private readonly document: () => AdfNode,
  ) {}

  /** Whether the page holds something that is not in the file. */
  get pending(): boolean {
    return this.unsent || this.refused || this.conflict || this.waiting !== undefined;
  }

  changed(): void {
    this.unsent = true;
    this.post({ type: "draft", revision: this.revision, adf: this.document() });
  }

  send(): void {
    if (!this.unsent || this.waiting !== undefined || this.readOnly || this.conflict || this.holding) return;
    this.unsent = false;
    this.waiting = ++this.sent;
    this.post({ type: "edit", seq: this.waiting, revision: this.revision, adf: this.document() });
  }

  request(action: Action): void {
    this.actions.push(action);
    this.send();
    this.drain();
  }

  /** The answers. Only the one to the edit that is waiting counts. */
  applied(seq: number, revision: number): boolean {
    if (seq !== this.waiting) return false;
    this.waiting = undefined;
    this.revision = revision;
    this.refused = false;
    if (!this.unsent) this.post({ type: "clean" });
    this.send();
    this.drain();
    return true;
  }

  rejected(seq: number): boolean {
    if (seq !== this.waiting) return false;
    this.waiting = undefined;
    this.refused = true;
    // Undo asked for now was meant for what the file never had.
    this.actions = this.actions.filter((a) => a !== "undo" && a !== "redo");
    // What was typed since may have put it right.
    this.send();
    this.drain();
    return true;
  }

  /** The page now shows the file. */
  loaded(revision: number, readOnly: boolean): void {
    this.revision = revision;
    this.readOnly = readOnly;
    this.drop();
    this.post({ type: "clean" });
    this.drain();
  }

  /** The page keeps what it has, which the file does not. */
  diverged(): void {
    this.conflict = true;
    this.holding = false;
    this.waiting = undefined;
    this.actions = this.actions.filter((a) => a !== "undo" && a !== "redo");
    this.drain();
  }

  /** Forgets what is not in the file. */
  drop(): void {
    this.unsent = this.refused = this.conflict = this.holding = false;
    this.waiting = undefined;
  }

  private drain(): void {
    if (this.waiting !== undefined || (this.unsent && !this.readOnly && !this.conflict)) return;
    while (!this.holding && this.actions.length > 0) {
      const type = this.actions.shift()!;
      if (type === "undo" || type === "redo") this.holding = true;
      this.post({ type });
    }
  }
}
