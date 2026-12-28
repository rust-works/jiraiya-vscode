// The comments of a Confluence page beside its text: as threads on the lines
// they are about, and in a list that also has those with no place in it.
// They come from jiraiya's own copy. Only "Sync Comments" asks Confluence.
import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import * as vscode from "vscode";
import { runStored, runSync, runUsers } from "../convert";
import { LatestRunner } from "../latest";
import { bodyHtml } from "./body";
import { Card, cardOf, labelOf } from "./cards";
import * as model from "./model";

/** VS Code itself keeps the threads that are closed on their lines until then. */
const DEBOUNCE_MS = 1000;
/**
 * Threads are changed a few at a time. Changing hundreds at once stops VS Code
 * for seconds, since it goes through all of them for each.
 */
const BATCH = 10;
const BATCH_PAUSE_MS = 30;
const MAX_IN_TEXT = 200;
const MAX_BODIES = 2000;
const NAMES = "jfm.names";

const jiraiya = () => vscode.workspace.getConfiguration("jfm").get<string>("path", "jiraiya");

/** jiraiya's own words for a failure. */
const reason = (stderr: string, exitCode: number) =>
  stderr.trim().replace(/^Error: /, "") || `jiraiya exited with status ${exitCode}`;

/** One open document. */
class Page {
  stored: model.Stored | undefined;
  /** The text that `stored` was placed in. */
  text = "";
  problem: string | undefined;
  readonly threads = new Map<string, { thread: vscode.CommentThread; as: string }>();
  /** Those with no place that were opened from the list. */
  readonly opened = new Set<string>();
  readonly abort = new AbortController();
  readonly runner: LatestRunner;

  constructor(readonly document: vscode.TextDocument, read: (page: Page) => Promise<void>) {
    this.runner = new LatestRunner(() => read(this));
  }

  dispose(): void {
    this.runner.dispose();
    this.abort.abort();
    this.threads.forEach(({ thread }) => thread.dispose());
  }
}

/** The comments of a document, for a page that draws it. */
export interface Shown {
  threads: readonly model.StoredThread[];
  /** The text that they were placed in. */
  text: string;
  cards: Card[];
}

type Item = { group: model.Group } | { thread: model.StoredThread; comment: model.StoredComment };

export class Comments implements vscode.TreeDataProvider<Item> {
  private readonly controller = vscode.comments.createCommentController("jfm.comments", "Confluence comments");
  private readonly log = vscode.window.createOutputChannel("JFM Comments");
  private readonly pages = new Map<string, Page>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly tree: vscode.TreeView<Item>;
  private current: vscode.Uri | undefined;
  private syncing = false;
  /** Bodies already converted. */
  private readonly bodies = new Map<string, Promise<string>>();
  private readonly didRead = new vscode.EventEmitter<vscode.Uri>();
  /** The comments of a document may have changed. */
  readonly onDidRead = this.didRead.event;
  private readonly revealed = new vscode.EventEmitter<{ uri: vscode.Uri; id: string }>();
  /** A comment was chosen in the list. */
  readonly onDidReveal = this.revealed.event;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.tree = vscode.window.createTreeView("jfm.comments", { treeDataProvider: this, showCollapseAll: true });
    context.subscriptions.push(
      this.controller,
      this.log,
      this.tree,
      this.changed,
      this.didRead,
      this.revealed,
      vscode.workspace.onDidOpenTextDocument((d) => this.track(d)),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (!e.contentChanges.length) return;
        this.moveOpen(e);
        this.track(e.document, DEBOUNCE_MS);
      }),
      vscode.workspace.onDidCloseTextDocument((d) => this.drop(d.uri)),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("jfm.path")) this.refresh();
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.refresh()),
      // The copy may have been changed from a terminal meanwhile.
      vscode.window.onDidChangeWindowState((s) => {
        if (s.focused) this.refresh();
      }),
      vscode.window.tabGroups.onDidChangeTabs(() => this.follow()),
      vscode.window.tabGroups.onDidChangeTabGroups(() => this.follow()),
      vscode.commands.registerCommand("jfm.comments.sync", () => this.sync()),
      vscode.commands.registerCommand("jfm.comments.show", (id: unknown) => this.show(String(id))),
      { dispose: () => this.pages.forEach((p) => p.dispose()) },
    );
    vscode.workspace.textDocuments.forEach((d) => this.track(d));
    this.follow();
  }

  /** The threads shown on `uri`, for tests. */
  threadsOn(uri: vscode.Uri): vscode.CommentThread[] {
    return [...(this.pages.get(uri.toString())?.threads.values() ?? [])].map((t) => t.thread);
  }

  /** What to show on a page that draws `uri`, if it is open and its comments are known. */
  shownOn(uri: vscode.Uri): Shown | undefined {
    const page = this.pages.get(uri.toString());
    if (!page?.stored) return undefined;
    return { threads: page.stored.threads, text: page.text, cards: page.stored.threads.map((t) => cardOf(t, (c) => this.name(c))) };
  }

  /** The bodies of a thread's comments, as HTML. */
  async bodiesOf({ threads }: Shown, id: string): Promise<string[] | undefined> {
    const thread = threads.find((t) => t.id === id);
    if (!thread) return undefined;
    const command = jiraiya();
    return Promise.all(
      [thread, ...thread.replies].map(({ body }) => {
        const key = JSON.stringify([command, body]);
        let html = this.bodies.get(key);
        if (!html) {
          if (this.bodies.size >= MAX_BODIES) this.bodies.clear();
          this.bodies.set(key, (html = bodyHtml(command, body, new AbortController().signal)));
        }
        return html;
      }),
    );
  }

  // ---- Which document ----

  private track(document: vscode.TextDocument, delay = 0): void {
    if (document.languageId !== "markdown" || !["file", "untitled", "vscode-remote"].includes(document.uri.scheme)) return;
    const key = document.uri.toString();
    let page = this.pages.get(key);
    if (!model.pageId(document.getText())) {
      if (page) this.drop(document.uri);
      return;
    }
    if (!page) {
      page = new Page(document, (p) => this.read(p));
      this.pages.set(key, page);
      this.redraw();
    }
    page.runner.request(delay);
  }

  private drop(uri: vscode.Uri): void {
    this.pages.get(uri.toString())?.dispose();
    if (!this.pages.delete(uri.toString())) return;
    this.redraw();
    this.didRead.fire(uri);
  }

  private refresh(): void {
    this.pages.forEach((p) => p.runner.request());
  }

  /** The list is of the file in front, in whichever editor it is. */
  private follow(): void {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    // Another kind of tab, such as the preview, leaves it as it is.
    if (!(input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom)) return;
    if (input.uri.toString() === this.current?.toString()) return;
    this.current = input.uri;
    this.redraw();
  }

  private get page(): Page | undefined {
    return this.current && this.pages.get(this.current.toString());
  }

  // ---- Reading the copy ----

  /** Where jiraiya finds the repository's settings, once the user trusts what is in it. */
  private folder(uri: vscode.Uri): string | undefined {
    return vscode.workspace.isTrusted && uri.scheme === "file" ? dirname(uri.fsPath) : undefined;
  }

  private async read(page: Page): Promise<void> {
    const { document, abort } = page;
    const version = document.version;
    const text = document.getText();
    try {
      const run = await runStored(jiraiya(), text, this.folder(document.uri), abort.signal);
      if (run.exitCode === 0) {
        page.stored = model.parseStored(run.stdout);
        page.text = text;
        page.problem = undefined;
      } else {
        const old = /unrecognized subcommand|unexpected argument/.test(run.stderr);
        page.problem = old ? "Comments need a newer jiraiya, one that has `confluence sync`." : reason(run.stderr, run.exitCode);
        page.stored = undefined;
      }
    } catch (error) {
      page.problem = `jiraiya could not read the comments: ${(error as Error).message}`;
      page.stored = undefined;
    }
    // A change since then has asked for another run, whose lines will be right.
    if (abort.signal.aborted || document.version !== version) return;
    this.redraw();
    this.didRead.fire(document.uri);
    await this.draw(page);
  }

  // ---- Threads in the text ----

  /**
   * Moves the open threads with the text at once: VS Code leaves these behind.
   * There are few, and all are placed anew soon after.
   */
  private moveOpen({ document, contentChanges }: vscode.TextDocumentChangeEvent): void {
    for (const { thread } of this.pages.get(document.uri.toString())?.threads.values() ?? []) {
      // One with no place stays at the top.
      if (thread.collapsibleState !== vscode.CommentThreadCollapsibleState.Expanded || thread.range.end.line === 0) continue;
      const { start, end } = thread.range;
      let span: model.Span = { startLine: start.line, startCharacter: start.character, endLine: end.line, endCharacter: end.character };
      for (const change of contentChanges) span = model.moved(span, change);
      const range = new vscode.Range(span.startLine, span.startCharacter, span.endLine, span.endCharacter);
      if (range.start.line !== start.line || range.end.line !== end.line) thread.range = range;
    }
  }

  private async draw(page: Page): Promise<void> {
    const { document, stored: copy } = page;
    const version = document.version;
    let changes = 0;
    /** Whether to go on. When not, the text or the copy has changed, and another run follows. */
    const next = async () => {
      if (++changes % BATCH === 0) await new Promise((done) => setTimeout(done, BATCH_PAUSE_MS));
      return !page.abort.signal.aborted && document.version === version && page.stored === copy;
    };
    const lines = Array.from({ length: document.lineCount }, (_, i) => document.lineAt(i).text);
    const wanted = new Set<string>();
    const inText = model.inText(copy?.threads ?? [], MAX_IN_TEXT);
    for (const stored of copy?.threads ?? []) {
      const position = model.groupOf(stored) === "text" ? stored.placement?.position : undefined;
      if (!inText.has(stored.id) && !page.opened.has(stored.id)) continue;
      wanted.add(stored.id);
      // One with no place goes on the first line, which is not page text, and says so.
      const span = position ? model.spanOf(position, lines, !!stored.placement?.reason.startsWith("marker")) : { startLine: 0, startCharacter: 0, endLine: 0, endCharacter: 0 };
      const comments = [stored, ...stored.replies];
      const names = comments.map((c) => this.name(c));
      const as = JSON.stringify([stored, names]);
      const range = new vscode.Range(span.startLine, span.startCharacter, span.endLine, span.endCharacter);
      const shown = page.threads.get(stored.id);
      // Set only when it differs, so that a thread being read is not disturbed by typing.
      if (shown?.as === as) {
        if (shown.thread.range?.isEqual(range)) continue;
        shown.thread.range = range;
        if (!(await next())) return;
        continue;
      }
      const thread = shown?.thread ?? this.controller.createCommentThread(document.uri, range, []);
      thread.range = range;
      thread.canReply = false;
      thread.label = model.describePlace(stored);
      thread.state = model.isResolved(stored) ? vscode.CommentThreadState.Resolved : vscode.CommentThreadState.Unresolved;
      thread.comments = comments.map((c, i) => this.comment(c, names[i]));
      page.threads.set(stored.id, { thread, as });
      if (!(await next())) return;
    }
    for (const [id, { thread }] of page.threads) {
      if (wanted.has(id)) continue;
      thread.dispose();
      page.threads.delete(id);
      if (!(await next())) return;
    }
  }

  private comment(c: model.StoredComment, name: string): vscode.Comment {
    const time = new Date(c.created_at);
    return {
      // Neither trusted nor with HTML: other people wrote it.
      body: new vscode.MarkdownString(c.body === null ? "*(text not stored)*" : model.readable(c.body)),
      mode: vscode.CommentMode.Preview,
      author: { name },
      label: labelOf(c) || undefined,
      timestamp: Number.isNaN(time.getTime()) ? undefined : time,
    };
  }

  private get names(): Record<string, string> {
    return this.context.globalState.get<Record<string, string>>(NAMES, {});
  }

  private name({ author_id }: model.StoredComment): string {
    return Object.hasOwn(this.names, author_id) ? this.names[author_id] : `Account …${author_id.slice(-6)}`;
  }

  /**
   * Opens a thread from the list: in the WYSIWYG editor if that is in front,
   * and else in the text, on its line or, when it has none, at the top.
   */
  private async show(id: string): Promise<void> {
    const page = this.page;
    if (!page?.stored?.threads.some((t) => t.id === id)) return;
    const { uri } = page.document;
    this.revealed.fire({ uri, id });
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    if (input instanceof vscode.TabInputCustom && input.uri.toString() === uri.toString()) return;
    const editor = await vscode.window.showTextDocument(page.document);
    if (!page.threads.has(id)) {
      page.opened.add(id);
      await this.draw(page);
    }
    const thread = page.threads.get(id)?.thread;
    if (!thread) return;
    const start = thread.range.start;
    editor.selection = new vscode.Selection(start, start);
    editor.revealRange(thread.range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
  }

  // ---- The list ----

  private redraw(): void {
    const { page } = this;
    void vscode.commands.executeCommand("setContext", "jfm.confluencePage", !!page);
    void vscode.commands.executeCommand("setContext", "jfm.commentsNotSynced", page?.stored?.synced === false);
    const unreadable = page?.stored?.unreadable;
    const placed = page?.stored?.threads.filter((t) => model.groupOf(t) === "text").length ?? 0;
    this.tree.message =
      page?.problem ??
      (unreadable ? `${unreadable} stored file(s) could not be read, so something may be missing.` : undefined) ??
      (placed > MAX_IN_TEXT ? `The text shows ${MAX_IN_TEXT} of ${placed} comments. Click one here to show it too.` : undefined) ??
      (page?.stored?.synced && !page.stored.threads.length ? "No comments." : undefined);
    const open = page?.stored?.threads.filter((t) => t.on_confluence && !model.isResolved(t)).length;
    this.tree.badge = open ? { value: open, tooltip: `${open} open` } : undefined;
    this.changed.fire();
  }

  getChildren(item?: Item): Item[] {
    const threads = this.page?.stored?.threads ?? [];
    if (!item) return model.GROUPS.filter(([g]) => threads.some((t) => model.groupOf(t) === g)).map(([group]) => ({ group }));
    if ("group" in item) {
      return threads.filter((t) => model.groupOf(t) === item.group).map((thread) => ({ thread, comment: thread }));
    }
    return item.comment === item.thread ? item.thread.replies.map((comment) => ({ thread: item.thread, comment })) : [];
  }

  getTreeItem(item: Item): vscode.TreeItem {
    const { Expanded, Collapsed, None } = vscode.TreeItemCollapsibleState;
    if ("group" in item) {
      const label = model.GROUPS.find(([g]) => g === item.group)![1];
      const node = new vscode.TreeItem(label, item.group === "gone" ? Collapsed : Expanded);
      node.id = item.group;
      return node;
    }
    const { thread, comment } = item;
    const first = thread === comment;
    const node = new vscode.TreeItem(model.summary(comment), first && thread.replies.length ? Collapsed : None);
    // So that what is folded stays so while the text is typed in.
    node.id = `${thread.id}/${comment.id}`;
    node.description = [this.name(comment), first && model.isResolved(thread) ? "resolved" : ""].filter(Boolean).join(" · ");
    node.tooltip = `${this.name(comment)}, ${new Date(comment.created_at).toLocaleString()}${first ? `\n${model.describePlace(thread)}` : ""}`;
    node.iconPath = new vscode.ThemeIcon(!first ? "reply" : model.isResolved(thread) ? "pass" : "comment");
    node.command = { command: "jfm.comments.show", title: "Show", arguments: [thread.id] };
    return node;
  }

  // ---- Asking Confluence ----

  private async sync(): Promise<void> {
    const { page } = this;
    const say = (message: string) => void vscode.window.showInformationMessage(message);
    if (!page) return say("Open the JFM file of a Confluence page, one with a `page_id`, to sync its comments.");
    if (!vscode.workspace.isTrusted) return say("Comments can be synced once this workspace is trusted.");
    const { document } = page;
    if (document.uri.scheme !== "file") return say("Save the file first: jiraiya reads the page's ID from it.");
    if (this.syncing) return;
    this.syncing = true;
    const command = jiraiya();
    const stop = new AbortController();
    const progress = { location: vscode.ProgressLocation.Notification, title: "Copying comments from Confluence", cancellable: true };
    try {
      const result = await vscode.window.withProgress(progress, async (_, token) => {
        token.onCancellationRequested(() => stop.abort());
        const folder = this.folder(document.uri);
        // jiraiya reads the file, which may not say yet what the editor does.
        const saved = document.isDirty ? await readFile(document.uri.fsPath, "utf8").catch(() => "") : document.getText();
        if (model.pageId(saved) !== model.pageId(document.getText())) throw new Error("the page's ID was changed. Save the file first.");
        const run = await runSync(command, document.uri.fsPath, folder, stop.signal);
        if (run.exitCode !== 0) throw new Error(reason(run.stderr, run.exitCode));
        await this.learnNames(command, document.getText(), folder, stop.signal);
        return run;
      });
      const notes = result.stderr.trim();
      const message = [model.describeSync(result.stdout), model.describeNotes(notes)].filter(Boolean).join(" ");
      if (!notes) return say(message);
      this.log.appendLine(notes);
      void vscode.window.showInformationMessage(message, "Details").then((chosen) => chosen && this.log.show());
    } catch (error) {
      if (!stop.signal.aborted) {
        void vscode.window.showErrorMessage(`The comments were not synced: ${(error as Error).message}`);
      }
    } finally {
      this.syncing = false;
      this.refresh();
    }
  }

  /** Looks up new authors while online. Without them the comments are still shown. */
  private async learnNames(command: string, text: string, folder: string | undefined, signal: AbortSignal): Promise<void> {
    try {
      const run = await runStored(command, text, folder, signal);
      const ids = run.exitCode === 0 ? model.unnamed(model.parseStored(run.stdout), this.names) : [];
      if (!ids.length) return;
      const found = await runUsers(command, ids, signal);
      if (found.exitCode === 0) await this.context.globalState.update(NAMES, { ...this.names, ...model.parseNames(found.stdout) });
    } catch {
      // The next sync asks again.
    }
  }
}
