import { randomBytes } from "node:crypto";
import { posix } from "node:path";
import * as vscode from "vscode";
import { runToAdf } from "./convert";
import { parseOutput } from "./diagnostics";
import { LatestRunner } from "./latest";
import { AdfNode, renderAdf } from "./render";
import { pageTitle } from "./title";

const DEBOUNCE_MS = 300;

/** The previews that are open, at most one for each document. */
export class Previews {
  private readonly open = new Map<string, Preview>();

  constructor(context: vscode.ExtensionContext) {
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
          new Preview(context.extensionUri, document, () => this.open.delete(key)),
        );
      }),
      vscode.workspace.onDidOpenTextDocument((d) => find(d)?.refresh()),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.contentChanges.length > 0) find(e.document)?.refresh(DEBOUNCE_MS);
      }),
      vscode.workspace.onDidCloseTextDocument((d) => find(d)?.documentClosed()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("jfm.path")) this.open.forEach((p) => p.refresh());
      }),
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
  private state: { html?: string; error?: string } = {};

  constructor(extensionUri: vscode.Uri, document: vscode.TextDocument, onClosed: () => void) {
    this.uri = document.uri;
    this.root = document.isUntitled
      ? undefined
      : (vscode.workspace.getWorkspaceFolder(this.uri)?.uri ?? vscode.Uri.joinPath(this.uri, ".."));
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
    });
    this.panel.onDidChangeViewState(() => {
      if (this.panel.visible) this.refresh();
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
  }

  private async text(): Promise<string> {
    const key = this.uri.toString();
    const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === key);
    if (open) return open.getText();
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(this.uri));
  }

  private async render(): Promise<void> {
    // A hidden preview is brought up to date when it is shown.
    if (!this.panel.visible) return;
    const command = vscode.workspace.getConfiguration("jfm").get<string>("path", "jiraiya");
    let next: typeof this.state;
    try {
      const text = await this.text();
      let run;
      try {
        run = await runToAdf(command, text, this.abort.signal, { validate: false });
      } catch (error) {
        const { code, message } = error as NodeJS.ErrnoException;
        const advice = code === "ENOENT" || code === "EACCES" ? " Install jiraiya, or set jfm.path." : "";
        throw new Error(`Could not run \`${command}\`: ${message}.${advice}`);
      }
      if (run.exitCode === 0) {
        const adf = JSON.parse(run.stdout) as AdfNode;
        const html = renderAdf(adf, {
          ...pageTitle(text),
          resolveImage: (path) => this.imageUri(path),
        });
        next = { html };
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
    this.post();
  }

  private imageUri(path: string): string | undefined {
    if (!this.root) return undefined;
    const uri = vscode.Uri.joinPath(this.uri, "..", path);
    const folder = this.root.path.endsWith("/") ? this.root.path : `${this.root.path}/`;
    return uri.path.startsWith(folder) ? this.panel.webview.asWebviewUri(uri).toString() : undefined;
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
<title>JFM preview</title>
</head>
<body>
<div id="error" role="status" hidden></div>
<main id="content"></main>
<script nonce="${nonce}" src="${file("preview.js")}"></script>
</body>
</html>`;
}
