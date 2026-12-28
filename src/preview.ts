import { parseThreadRequest } from "./comments/cards";
import { carried, placeThreads } from "./comments/place";
import type { Comments, Shown } from "./comments/view";
import { imageOptions, imageRoot } from "./images";
import { randomBytes } from "node:crypto";
import { posix } from "node:path";
import * as vscode from "vscode";
import { lacksSourceMap, Run, runSplice, runToAdf } from "./convert";
import { parseOutput, splitLines } from "./diagnostics";
import {
  blockLines,
  blockSource,
  changedRange,
  editAdf,
  onlyBlockChanged,
  parseRequest,
  Request,
  SourceLines,
  spliceRefusal,
} from "./edit";
import { LatestRunner } from "./latest";
import { AdfNode, renderAdf } from "./render";
import { pageTitle } from "./title";

const DEBOUNCE_MS = 100;

/** A rendering that can be edited: exactly what it was made from. */
interface Rendered {
  revision: number;
  /** Undefined when the file was read from disk because it was not open. */
  version: number | undefined;
  text: string;
  adf: AdfNode;
  /** The JSON as jiraiya printed it, which holds `adf`. */
  json: string;
  sourceMap: SourceLines[];
}

/** The previews that are open, at most one for each document. */
export class Previews {
  private readonly open = new Map<string, Preview>();

  constructor(context: vscode.ExtensionContext, comments: Comments) {
    const find = (d: vscode.TextDocument) => this.open.get(d.uri.toString());
    context.subscriptions.push(
      vscode.commands.registerCommand("jfm.showPreviewToSide", () => {
        const document = vscode.window.activeTextEditor?.document;
        if (document?.languageId !== "markdown") {
          void vscode.window.showInformationMessage("Open a Markdown file to preview it.");
          return;
        }
        const key = document.uri.toString();
        const existing = this.open.get(key);
        if (existing) {
          existing.reveal();
          return;
        }
        this.open.set(
          key,
          new Preview(context.extensionUri, document, comments, () => this.open.delete(key)),
        );
      }),
      comments.onDidRead((uri) => this.open.get(uri.toString())?.refresh()),
      comments.onDidReveal(({ uri, id }) => this.open.get(uri.toString())?.revealThread(id)),
      vscode.workspace.onDidOpenTextDocument((d) => find(d)?.refresh()),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.contentChanges.length > 0) find(e.document)?.refresh(DEBOUNCE_MS);
      }),
      vscode.workspace.onDidCloseTextDocument((d) => find(d)?.documentClosed()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("jfm.path") || e.affectsConfiguration("jfm.images")) this.open.forEach((p) => p.refresh());
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.open.forEach((p) => p.refresh())),
      { dispose: () => [...this.open.values()].forEach((p) => p.dispose()) },
    );
  }
}

class Preview {
  private readonly uri: vscode.Uri;
  private readonly panel: vscode.WebviewPanel;
  private readonly runner = new LatestRunner(() => this.render());
  private readonly abort = new AbortController();
  /** The folder that local images may come from, if the document has one. */
  private readonly root: vscode.Uri | undefined;
  /** What the webview should show. It asks again whenever it is loaded anew. */
  private state: { html?: string; error?: string; revision?: number } = {};
  /** Kept when the document is closed, as the page is. */
  private shown: Shown | undefined;
  private rendered: Rendered | undefined;
  private revisions = 0;
  private editing = false;
  private visible = true;

  constructor(extensionUri: vscode.Uri, document: vscode.TextDocument, private readonly comments: Comments, onClosed: () => void) {
    this.uri = document.uri;
    this.root = imageRoot(this.uri);
    const media = vscode.Uri.joinPath(extensionUri, "media");
    this.panel = vscode.window.createWebviewPanel(
      "jfm.preview",
      `Preview ${posix.basename(this.uri.path)}`,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      {
        enableScripts: true,
        localResourceRoots: this.root ? [media, this.root] : [media],
      },
    );
    const { webview } = this.panel;
    webview.onDidReceiveMessage((message: unknown) => {
      if (message === "ready") this.post();
      else {
        const thread = parseThreadRequest(message);
        if (thread !== undefined) return void this.sendThread(thread);
        const request = parseRequest(message);
        if (request) void this.obey(request);
      }
    });
    this.panel.onDidChangeViewState(() => {
      // Not on a change of focus, which would redraw the page under the pointer.
      if (this.panel.visible && !this.visible) this.refresh();
      this.visible = this.panel.visible;
    });
    this.panel.onDidDispose(() => {
      this.runner.dispose();
      this.abort.abort();
      onClosed();
    });
    webview.html = shell(webview, media);
    this.refresh();
  }

  reveal(): void {
    this.panel.reveal(undefined, true);
  }

  refresh(delay = 0): void {
    this.runner.request(delay);
  }

  documentClosed(): void {
    // An untitled document is gone. A file may have dropped unsaved edits.
    if (this.uri.scheme === "untitled") this.dispose();
    else this.refresh();
  }

  dispose(): void {
    this.panel.dispose();
  }

  private post(): void {
    void this.panel.webview.postMessage(this.state);
    void this.panel.webview.postMessage({ type: "threads", cards: this.shown?.cards ?? [] });
  }

  private async sendThread(id: string): Promise<void> {
    const bodies = this.shown && (await this.comments.bodiesOf(this.shown, id));
    if (bodies && !this.abort.signal.aborted) void this.panel.webview.postMessage({ type: "thread", id, bodies });
  }

  revealThread(id: string): void {
    if (this.panel.visible) void this.panel.webview.postMessage({ type: "reveal", id });
  }

  private document(): vscode.TextDocument | undefined {
    const key = this.uri.toString();
    return vscode.workspace.textDocuments.find((d) => d.uri.toString() === key);
  }

  private command(): string {
    return vscode.workspace.getConfiguration("jfm").get<string>("path", "jiraiya");
  }

  private async convert(command: string, text: string, sourceMap: boolean): Promise<Run> {
    try {
      return await runToAdf(command, text, this.abort.signal, { validate: false, sourceMap });
    } catch (error) {
      const { code, message } = error as NodeJS.ErrnoException;
      const advice = code === "ENOENT" || code === "EACCES" ? " Install jiraiya, or set jfm.path." : "";
      throw new Error(`Could not run \`${command}\`: ${message}.${advice}`);
    }
  }

  private async render(): Promise<void> {
    // A hidden preview is brought up to date when it is shown.
    if (!this.panel.visible) return;
    const command = this.command();
    let next: typeof this.state;
    let rendered: Rendered | undefined;
    try {
      const open = this.document();
      const version = open?.version;
      const text = open
        ? open.getText()
        : new TextDecoder().decode(await vscode.workspace.fs.readFile(this.uri));
      // Editing is not offered in an untrusted workspace, or on a read-only file system.
      let editable =
        vscode.workspace.isTrusted && vscode.workspace.fs.isWritableFileSystem(this.uri.scheme) !== false;
      if (open) this.shown = this.comments.shownOn(this.uri);
      const { shown } = this;
      let mapping = editable || !!shown?.threads.length;
      let run = await this.convert(command, text, mapping);
      if (mapping && lacksSourceMap(run)) {
        // An older jiraiya: preview as before.
        editable = mapping = false;
        run = await this.convert(command, text, false);
      }
      if (run.exitCode === 0) {
        let adf = JSON.parse(run.stdout) as AdfNode;
        let places;
        if (mapping) {
          const mapped = JSON.parse(run.stdout) as { adf: AdfNode; sourceMap: SourceLines[] };
          adf = mapped.adf;
          if (shown) places = placeThreads(adf, mapped.sourceMap, carried(shown.threads, shown.text, text));
          const same = this.rendered?.text === text && this.rendered.version === version;
          if (editable) rendered = {
            revision: same ? this.rendered!.revision : ++this.revisions,
            version,
            text,
            adf,
            json: run.stdout.trim(),
            sourceMap: mapped.sourceMap,
          };
        }
        const html = renderAdf(adf, {
          ...pageTitle(text),
          ...imageOptions(this.uri, this.panel.webview, this.root),
          editable,
          places,
        });
        next = { html, revision: rendered?.revision };
      } else {
        const problem = parseOutput(run.stderr, run.exitCode, text).find((p) => p.severity === "error");
        const line = problem?.located ? `Line ${problem.line + 1}: ` : "";
        // jiraiya's own line number counts from after the frontmatter.
        const message = problem?.message.split("\n")[0].replace(/^line \d+: /, "") ?? "";
        next = { html: this.state.html, error: line + message };
      }
    } catch (error) {
      // The last good content stays, under the message.
      next = { html: this.state.html, error: (error as Error).message };
    }
    if (this.abort.signal.aborted) return;
    this.state = next;
    this.rendered = rendered;
    this.post();
  }

  // ---- Editing ----

  private async obey(request: Request): Promise<void> {
    let failure: string | undefined;
    if (this.editing) failure = "Another change is still being made.";
    else {
      this.editing = true;
      try {
        failure = await this.edit(request);
      } catch (error) {
        failure = (error as Error).message;
      } finally {
        this.editing = false;
      }
    }
    if (this.abort.signal.aborted) return;
    if (request.type === "block" || request.type === "status") {
      // The dialog stays open on a failure, so that nothing typed is lost.
      void this.panel.webview.postMessage({ result: { id: request.id, failure } });
    } else if (failure) {
      void vscode.window.showWarningMessage(`JFM preview did not change the document. ${failure}`);
    }
    // Draw again now: to show the change, or to undo what the webview shows.
    if (request.type !== "source") this.refresh();
  }

  /** Makes the change, or says why it was not made. */
  private async edit(request: Request): Promise<string | undefined> {
    const stale = "The document has changed since this preview was drawn.";
    const rendered = this.rendered;
    if (!vscode.workspace.isTrusted) return "The workspace is not trusted.";
    if (!rendered || rendered.revision !== request.revision) return stale;
    let document = this.document();
    if (document && rendered.version !== undefined && document.version !== rendered.version) return stale;
    document ??= await vscode.workspace.openTextDocument(this.uri);
    const version = document.version;
    if (document.getText() !== rendered.text) return stale;
    const eol = document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";

    let after: string;
    if (request.type === "task" || request.type === "status") {
      const adf = editAdf(rendered.adf, request);
      if (!adf) return "There is nothing to change there.";
      const run = await runSplice(this.command(), rendered.text, adf, rendered.json, this.abort.signal);
      if (run.exitCode !== 0) return run.stderr.trim().split("\n")[0] || "jiraiya could not write the change.";
      const refusal = spliceRefusal(run.stderr);
      if (refusal) return `${refusal} Edit the source instead.`;
      after = run.stdout;
    } else {
      const lines = blockLines(
        rendered.sourceMap,
        request.index,
        rendered.adf.content?.length ?? 0,
        document.lineCount,
      );
      if (!lines) return "The lines of this block are not known.";
      const range = new vscode.Range(
        document.lineAt(lines.startLine - 1).range.start,
        document.lineAt(lines.endLine - 1).range.end,
      );
      if (request.type === "source") {
        const source = splitLines(document.getText(range)).join("\n");
        void this.panel.webview.postMessage({
          source: { revision: rendered.revision, index: request.index, text: source },
        });
        return undefined;
      }
      const source = blockSource(request.source, eol);
      if (source.trim() === "") return "A block cannot be emptied here. Delete it in the editor.";
      after =
        rendered.text.slice(0, document.offsetAt(range.start)) +
        source +
        rendered.text.slice(document.offsetAt(range.end));
      const check = await this.convert(this.command(), after, false);
      if (check.exitCode !== 0) {
        const problem = parseOutput(check.stderr, check.exitCode, after).find((p) => p.severity === "error");
        return problem?.message.split("\n")[0].replace(/^line \d+: /, "") ?? "It cannot be converted.";
      }
      // An unclosed fence or container would take in the blocks that follow.
      if (!onlyBlockChanged(rendered.adf, JSON.parse(check.stdout) as AdfNode, request.index)) {
        return "This would change other blocks too. Is a ``` or ::: left open?";
      }
    }

    // The document may have changed, or been closed, while jiraiya ran.
    if (document.isClosed || document.version !== version) return stale;
    if (after === rendered.text) return undefined;
    const change = changedRange(rendered.text, after);
    const edit = new vscode.WorkspaceEdit();
    edit.replace(
      this.uri,
      new vscode.Range(document.positionAt(change.start), document.positionAt(change.end)),
      change.text,
    );
    return (await vscode.workspace.applyEdit(edit)) ? undefined : "VS Code did not accept the change.";
  }
}

/** The page around the content, which arrives by message. */
function shell(webview: vscode.Webview, media: vscode.Uri): string {
  const nonce = randomBytes(16).toString("base64");
  const file = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, name)).toString();
  // Only style attributes may be inline: the renderer writes checked values there.
  const csp = [
    "default-src 'none'",
    `img-src ${webview.cspSource} https:`,
    `style-src ${webview.cspSource}`,
    "style-src-attr 'unsafe-inline'",
    `script-src 'nonce-${nonce}'`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${file("preview.css")}">
<link rel="stylesheet" href="${file("comments.css")}">
<title>JFM preview</title>
</head>
<body>
<div id="error" role="status" hidden></div>
<main id="content"></main>
<section id="threads" aria-label="Comments" hidden></section>
<div id="thread" role="dialog" aria-label="Comment" tabindex="-1" hidden></div>
<button id="edit-block" type="button" hidden>Edit source</button>
<form id="editor" hidden aria-label="Edit">
<div id="editor-title"></div>
<textarea id="editor-source" rows="8" spellcheck="false" aria-label="JFM source"></textarea>
<div id="editor-status">
<label>Text <input id="editor-text" type="text" maxlength="255"></label>
<label>Colour <select id="editor-color"></select></label>
</div>
<div id="editor-failure" role="alert" hidden></div>
<div class="editor-buttons">
<button type="submit">Apply</button>
<button type="button" id="editor-cancel">Cancel</button>
</div>
</form>
<script nonce="${nonce}" src="${file("comments.js")}"></script>
<script nonce="${nonce}" src="${file("preview.js")}"></script>
</body>
</html>`;
}
