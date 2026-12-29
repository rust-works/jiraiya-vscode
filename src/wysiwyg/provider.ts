// The WYSIWYG editor. The `TextDocument` stays the model: the page sends its
// document, `convert splice` turns that into text, and one `WorkspaceEdit`
// replaces what differs. Nothing is saved for the user.
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { carried, placeThreads } from "../comments/place";
import type { Comments } from "../comments/view";
import { runFromAdf, runTextMap, runToAdf } from "../convert";
import { imageOptions, imageRoot, imageSources } from "../images";
import { changedRange, SourceLines } from "../edit";
import type { AdfNode } from "../render";
import { pageTitle } from "../title";
import { Mapped, toPlace, toSource } from "./cursor";
import { FromPage, parseMessage, ToPage } from "./messages";
import { stringifyLike } from "./numbers";
import { meaning, read, Reading, write } from "./session";

export const VIEW_TYPE = "jfm.wysiwyg";
const DEBOUNCE_MS = 100;
const FLUSH_MS = 3000;
const CURSOR_MS = 50;

export function registerWysiwyg(context: vscode.ExtensionContext, comments: Comments): void {
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      VIEW_TYPE,
      {
        resolveCustomTextEditor: (document, panel) => {
          new Editor(context.extensionUri, document, panel, comments);
        },
      },
      // Kept when hidden, so that the cursor and a refused change are not lost.
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    ...[
      ["jfm.openWysiwyg", vscode.ViewColumn.Active],
      ["jfm.openWysiwygToSide", vscode.ViewColumn.Beside],
    ].map(([command, column]) =>
      vscode.commands.registerCommand(command as string, async (uri?: vscode.Uri) => {
        uri ??= vscode.window.activeTextEditor?.document.uri;
        if (!uri) {
          void vscode.window.showInformationMessage("Open a Markdown file first.");
          return;
        }
        await vscode.commands.executeCommand("vscode.openWith", uri, VIEW_TYPE, column);
      }),
    ),
  );
}

class Editor {
  private readonly abort = new AbortController();
  private closed = false;
  /** What the page holds that may not be in the file. */
  private draft: { revision: number; adf: AdfNode } | undefined;
  /** The versions that the page's document may be written over. */
  private lineage = new Set<number>();
  /** What the page was last given or had accepted, and the version it was. */
  private current: { version: number; text: string; reading: Reading } | undefined;
  /** Work is done one piece at a time, in order. */
  private queue: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | undefined;
  /** The text our own edit is about to make. */
  private expected: string | undefined;
  private flushed: (() => void) | undefined;
  /** The text's map at one version, made when a cursor first needs it. */
  private map: { version: number; mapped: Promise<Mapped | undefined>; stop: AbortController } | undefined;
  private cursorTimer: NodeJS.Timeout | undefined;

  constructor(
    extensionUri: vscode.Uri,
    private readonly document: vscode.TextDocument,
    private readonly panel: vscode.WebviewPanel,
    private readonly comments: Comments,
  ) {
    const { webview } = panel;
    const scripts = vscode.Uri.joinPath(extensionUri, "out", "webview");
    const media = vscode.Uri.joinPath(extensionUri, "media");
    const root = imageRoot(document.uri);
    webview.options = { enableScripts: true, localResourceRoots: [scripts, media, ...(root ? [root] : [])] };

    const same = (d: vscode.TextDocument) => d.uri.toString() === document.uri.toString();
    const subscriptions = [
      webview.onDidReceiveMessage((m: unknown) => {
        const message = parseMessage(m);
        if (message) this.obey(message);
      }),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (!same(e.document) || e.contentChanges.length === 0) return;
        if (e.document.getText() === this.expected) return;
        this.reload(DEBOUNCE_MS);
      }),
      vscode.window.onDidChangeTextEditorSelection((e) => {
        // While this editor has the focus, the text editor follows, and does not lead.
        if (!same(e.textEditor.document) || panel.active) return;
        this.follow(e.textEditor);
      }),
      vscode.workspace.onWillSaveTextDocument((e) => {
        if (same(e.document)) e.waitUntil(this.flush());
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("jfm.path") || e.affectsConfiguration("jfm.images")) this.reload();
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.reload()),
      comments.onDidRead((uri) => {
        if (uri.toString() === document.uri.toString()) void this.showComments();
      }),
      comments.onDidReveal(({ uri, id }) => {
        if (uri.toString() === document.uri.toString()) this.post({ type: "reveal", id });
      }),
    ];
    panel.onDidDispose(() => {
      this.closed = true;
      clearTimeout(this.timer);
      clearTimeout(this.cursorTimer);
      this.map?.stop.abort();
      this.flushed?.();
      subscriptions.forEach((s) => s.dispose());
      // After the edits already sent, which are still written.
      this.enqueue(() => this.rescue());
    });
    webview.html = shell(webview, scripts, media);
  }

  private obey(message: FromPage): void {
    switch (message.type) {
      case "reload":
        this.draft = undefined;
        this.reload();
        break;
      case "ready":
        this.reload();
        break;
      case "draft":
        this.draft = { revision: message.revision, adf: message.adf };
        break;
      case "clean":
        this.draft = undefined;
        break;
      case "edit":
        this.enqueue(() => this.apply(message));
        break;
      case "undo":
      case "redo":
      case "save":
        // After the edits sent before it.
        this.enqueue(async () => {
          if (this.closed) return;
          if (message.type === "save") {
            // Not awaited: saving waits for this queue.
            if (this.panel.active) void this.document.save();
            return;
          }
          if (this.panel.active) await vscode.commands.executeCommand(message.type);
          // The page waits for this, whether or not anything changed.
          clearTimeout(this.timer);
          await this.show();
        });
        break;
      case "flushed":
        this.flushed?.();
        break;
      case "cursor":
        void this.lead(message);
        break;
      case "thread":
        void this.sendThread(message.id);
        break;
    }
  }

  /** The map of the text the page shows, or nothing if the file has moved on. */
  private async mapped(): Promise<Mapped | undefined> {
    const current = this.current;
    if (!current || current.version !== this.document.version) return undefined;
    if (this.map?.version !== current.version) {
      // One for an earlier text is of no more use, and on a long page is slow.
      this.map?.stop.abort();
      const stop = new AbortController();
      const mapped = runTextMap(this.command(), current.text, stop.signal).then(
        (run) => (run.exitCode === 0 ? (JSON.parse(run.stdout) as Mapped) : undefined),
        // An older jiraiya, or none: there is no cursor sync.
        () => undefined,
      );
      this.map = { version: current.version, mapped, stop };
    }
    const mapped = await this.map.mapped;
    return current.version === this.document.version ? mapped : undefined;
  }

  /** Puts the page's cursor where `editor`'s is. */
  private follow(editor: vscode.TextEditor): void {
    clearTimeout(this.cursorTimer);
    this.cursorTimer = setTimeout(async () => {
      const mapped = await this.mapped();
      if (!mapped || this.closed || this.panel.active) return;
      const { line, character } = editor.selection.active;
      const place = toPlace(mapped, line + 1, character + 1);
      if (place) this.post({ type: "cursor", revision: this.document.version, ...place });
    }, CURSOR_MS);
  }

  /** Puts the cursor of each text editor of this document where the page's is. */
  private async lead({ revision, block, offset }: Extract<FromPage, { type: "cursor" }>): Promise<void> {
    const editors = () => vscode.window.visibleTextEditors.filter((e) => e.document === this.document);
    if (!this.panel.active || editors().length === 0) return;
    const mapped = await this.mapped();
    if (!mapped || !this.panel.active || revision !== this.document.version) return;
    const source = toSource(mapped, { block, offset });
    if (!source) return;
    const at = this.document.validatePosition(new vscode.Position(source.line - 1, source.column - 1));
    for (const editor of editors()) {
      editor.selection = new vscode.Selection(at, at);
      editor.revealRange(new vscode.Range(at, at), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    }
  }

  /** Sends the comments, and where they are if the page shows the text as it is. */
  private async showComments(): Promise<void> {
    const shown = this.comments.shownOn(this.document.uri);
    this.post({ type: "threads", cards: shown?.cards ?? [] });
    const { current } = this;
    // The page moves the ones it has while it is typed in, until the next.
    if (!current || current.version !== this.document.version) return;
    const revision = current.version;
    if (!shown?.threads.length) return this.post({ type: "places", revision, stretches: [], beside: [] });
    try {
      const run = await runToAdf(this.command(), current.text, this.abort.signal, { validate: false, sourceMap: true });
      if (run.exitCode !== 0 || this.document.version !== revision) return;
      const { adf, sourceMap } = JSON.parse(run.stdout) as { adf: AdfNode; sourceMap: SourceLines[] };
      this.post({ type: "places", revision, ...placeThreads(adf, sourceMap, carried(shown.threads, shown.text, current.text)) });
    } catch {
      // Without places, the comments are still in the list.
    }
  }

  private async sendThread(id: string): Promise<void> {
    const shown = this.comments.shownOn(this.document.uri);
    const bodies = shown && (await this.comments.bodiesOf(shown, id));
    if (bodies) this.post({ type: "thread", id, bodies });
  }

  private enqueue(work: () => Promise<void>): void {
    this.queue = this.queue.then(async () => {
      try {
        await work();
      } catch (error) {
        this.post({ type: "failed", reason: (error as Error).message });
      }
    });
  }

  private post(message: ToPage): void {
    if (!this.closed) void this.panel.webview.postMessage(message);
  }

  private command(): string {
    return vscode.workspace.getConfiguration("jfm").get<string>("path", "jiraiya");
  }

  /** Why the document may not be changed, whatever it says. */
  private locked(): string | undefined {
    if (!vscode.workspace.isTrusted) return "The workspace is not trusted, so this view is read-only.";
    if (vscode.workspace.fs.isWritableFileSystem(this.document.uri.scheme) === false) {
      return "The file is read-only.";
    }
    return undefined;
  }

  private reload(delay = 0): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.enqueue(() => this.show()), delay);
  }

  private async show(): Promise<void> {
    if (this.closed) return;
    const { version } = this.document;
    const text = this.document.getText();
    const command = this.command();
    this.current = undefined;
    let reading: Reading;
    try {
      reading = await read(command, text, this.abort.signal);
    } catch (error) {
      const { code, message } = error as NodeJS.ErrnoException;
      const reason =
        code === "ENOENT" || code === "EACCES"
          ? `Could not run \`${command}\`: ${message}. Install jiraiya, or set jfm.path.`
          : message;
      this.post({ type: "failed", reason });
      return;
    }
    reading.readOnly = this.locked() ?? reading.readOnly;
    this.current = { version, text, reading };
    // A draft from before this text is not to be written over it.
    this.lineage = new Set([version]);
    const { webview } = this.panel;
    const images = imageSources(reading.adf, imageOptions(this.document.uri, webview, imageRoot(this.document.uri)));
    this.post({ type: "doc", revision: version, adf: reading.adf, readOnly: reading.readOnly, images, ...pageTitle(text) });
    void this.showComments();
    // After a change made in the text editor, its cursor still leads.
    const editor = vscode.window.activeTextEditor;
    if (!this.panel.active && editor?.document === this.document) this.follow(editor);
  }

  private async apply({ seq, revision, adf }: Extract<FromPage, { type: "edit" }>): Promise<void> {
    const before = this.current;
    const refuse = (reason: string) => this.post({ type: "refused", seq, reason });
    const stale = () => {
      refuse("The file changed while you were typing.");
      this.reload();
    };
    if (!before || before.version !== revision || this.document.version !== revision) return stale();
    const locked = this.locked() ?? before.reading.readOnly;
    if (locked) return refuse(locked);

    const written = await write(this.command(), before.text, before.reading, adf, this.abort.signal);
    if (!written.ok) return refuse(written.reason);
    if (this.document.version !== revision) return stale();
    if (written.text !== before.text) {
      const change = changedRange(before.text, written.text);
      const edit = new vscode.WorkspaceEdit();
      edit.replace(
        this.document.uri,
        new vscode.Range(this.document.positionAt(change.start), this.document.positionAt(change.end)),
        change.text,
      );
      this.expected = written.text;
      try {
        if (!(await vscode.workspace.applyEdit(edit))) return refuse("VS Code did not accept the change.");
      } finally {
        this.expected = undefined;
      }
    }
    this.current = { version: this.document.version, text: written.text, reading: written.reading };
    this.lineage.add(this.document.version);
    // Written after the editor went: it must not be left out of sight.
    if (this.closed && written.text !== before.text) await this.surface();
    this.post({ type: "applied", seq, revision: this.document.version });
  }

  private async surface(): Promise<void> {
    await vscode.window.showTextDocument(this.document.uri, { preview: false });
    void vscode.window.showWarningMessage(
      "Typing that had not reached the file when its editor closed has been written to it. It is not saved.",
    );
  }

  /**
   * Keeps what was typed and not written when the editor closed: in the file
   * if it can be, or else in a new untitled document.
   */
  private async rescue(): Promise<void> {
    const draft = this.draft;
    const before = this.current;
    this.draft = undefined;
    if (!draft || (before && meaning(draft.adf) === meaning(before.reading.adf))) return;
    const command = this.command();
    let reason = this.locked() ?? before?.reading.readOnly;
    if (!before) reason ??= "The file could not be read.";
    else if (!this.lineage.has(draft.revision) || this.document.version !== before.version) {
      reason ??= "The file had changed.";
    }
    if (before && !reason) {
      const written = await write(command, before.text, before.reading, draft.adf, this.abort.signal);
      if (!written.ok) reason = written.reason;
      else if (written.text === before.text) return;
      else {
        const change = changedRange(before.text, written.text);
        const document = await vscode.workspace.openTextDocument(this.document.uri);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(
          document.uri,
          new vscode.Range(document.positionAt(change.start), document.positionAt(change.end)),
          change.text,
        );
        if (document.getText() === before.text && (await vscode.workspace.applyEdit(edit))) {
          return this.surface();
        }
        reason = "The file had changed.";
      }
    }
    const json = before ? stringifyLike(draft.adf, before.reading.json) : JSON.stringify(draft.adf);
    const jfm = await runFromAdf(command, json, this.abort.signal);
    const content = jfm.exitCode === 0 ? jfm.stdout : json;
    const copy = await vscode.workspace.openTextDocument({ language: "markdown", content });
    await vscode.window.showTextDocument(copy, { preview: false });
    void vscode.window.showWarningMessage(
      `What you typed could not be written to the file, so it is in this new document. ${reason}`,
    );
  }

  /** Waits, for a while, for what has been typed to reach the document. */
  private flush(): Promise<vscode.TextEdit[]> {
    const done = new Promise<void>((resolve) => {
      this.flushed = resolve;
      this.post({ type: "flush" });
    }).then(() => this.queue);
    const late = new Promise<void>((resolve) => setTimeout(resolve, FLUSH_MS));
    return Promise.race([done, late]).then(() => []);
  }
}

const TOOLS: [string, string, string][] = [
  ["paragraph", "¶", "Paragraph"],
  ["h1", "H1", "Heading 1"],
  ["h2", "H2", "Heading 2"],
  ["h3", "H3", "Heading 3"],
  ["bold", "B", "Bold"],
  ["italic", "I", "Italic"],
  ["underline", "U", "Underline"],
  ["strike", "S", "Strikethrough"],
  ["code", "&lt;&gt;", "Code"],
  ["bullet", "• List", "Bulleted list"],
  ["ordered", "1. List", "Numbered list"],
  ["outdent", "⇤", "Outdent"],
  ["indent", "⇥", "Indent"],
  ["rowAdd", "+ Row", "Add a table row"],
  ["rowDelete", "− Row", "Delete the table row"],
  ["columnAdd", "+ Column", "Add a table column"],
  ["columnDelete", "− Column", "Delete the table column"],
];

/** The page around the editor. The document arrives by message. */
function shell(webview: vscode.Webview, scripts: vscode.Uri, media: vscode.Uri): string {
  const nonce = randomBytes(16).toString("base64");
  const file = (folder: vscode.Uri, name: string) =>
    webview.asWebviewUri(vscode.Uri.joinPath(folder, name)).toString();
  // ProseMirror adds one style sheet of its own and sets style attributes.
  const csp = [
    "default-src 'none'",
    `img-src ${webview.cspSource} https:`,
    `style-src ${webview.cspSource} 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    `script-src 'nonce-${nonce}'`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  const buttons = TOOLS.map(
    ([command, label, title]) =>
      `<button type="button" data-command="${command}" title="${title}" aria-label="${title}">${label}</button>`,
  ).join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${file(media, "preview.css")}">
<link rel="stylesheet" href="${file(media, "comments.css")}">
<link rel="stylesheet" href="${file(media, "editor.css")}">
<title>JFM editor</title>
</head>
<body>
<header>
<div id="toolbar" role="toolbar" aria-label="Formatting" hidden>${buttons}</div>
<div id="notice" role="status" hidden><span id="notice-text"></span>
<button type="button" id="discard" hidden>Load the file, dropping what is not in it</button></div>
</header>
<div id="title" hidden><p id="subtitle" class="page-subtitle"></p><h1 id="page-title" class="page-title"></h1></div>
<main id="content"></main>
<section id="threads" aria-label="Comments" hidden></section>
<div id="thread" role="dialog" aria-label="Comment" tabindex="-1" hidden></div>
<script nonce="${nonce}" src="${file(media, "comments.js")}"></script>
<script nonce="${nonce}" src="${file(scripts, "editor.js")}"></script>
</body>
</html>`;
}
