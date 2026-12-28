import * as vscode from "vscode";
import { Comments } from "./comments/view";
import { runToAdf } from "./convert";
import { isJfm, parseOutput, Problem } from "./diagnostics";
import { Previews } from "./preview";
import { registerTextInput } from "./text/input";
import { registerWysiwyg } from "./wysiwyg/provider";

const DEBOUNCE_MS = 400;

export function activate(context: vscode.ExtensionContext): { comments: Comments } {
  const collection = vscode.languages.createDiagnosticCollection("jfm");
  const timers = new Map<string, NodeJS.Timeout>();
  const running = new Map<string, AbortController>();
  let reportedFailure = false;

  const cancel = (key: string) => {
    clearTimeout(timers.get(key));
    timers.delete(key);
    running.get(key)?.abort();
    running.delete(key);
  };

  const toDiagnostic = (document: vscode.TextDocument, p: Problem) => {
    const line = document.lineAt(Math.min(p.line, document.lineCount - 1));
    const diagnostic = new vscode.Diagnostic(
      line.range,
      p.located ? p.message : `${p.message}\n(jiraiya reported no line for this)`,
      p.severity === "error"
        ? vscode.DiagnosticSeverity.Error
        : vscode.DiagnosticSeverity.Warning,
    );
    diagnostic.source = "jiraiya";
    return diagnostic;
  };

  const validate = async (document: vscode.TextDocument) => {
    const key = document.uri.toString();
    cancel(key);
    const controller = new AbortController();
    running.set(key, controller);
    const version = document.version;
    const text = document.getText();
    const command = vscode.workspace.getConfiguration("jfm").get<string>("path", "jiraiya");
    try {
      const { exitCode, stderr } = await runToAdf(command, text, controller.signal, {
        validate: true,
      });
      if (controller.signal.aborted || document.version !== version) return;
      collection.set(
        document.uri,
        parseOutput(stderr, exitCode, text).map((p) => toDiagnostic(document, p)),
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      collection.delete(document.uri);
      if (!reportedFailure) {
        reportedFailure = true;
        void vscode.window.showWarningMessage(
          `JFM validation could not run \`${command}\`: ${(error as Error).message}. ` +
            "Install jiraiya, or set `jfm.path`.",
        );
      }
    }
  };

  /** Validates or clears `document`, as the settings ask. */
  const refresh = (document: vscode.TextDocument, delay = 0) => {
    if (document.languageId !== "markdown") return;
    const key = document.uri.toString();
    cancel(key);
    const mode = vscode.workspace.getConfiguration("jfm").get<string>("validate", "jfmFiles");
    if (mode === "off" || (mode === "jfmFiles" && !isJfm(document.getText()))) {
      collection.delete(document.uri);
      return;
    }
    timers.set(key, setTimeout(() => void validate(document), delay));
  };

  context.subscriptions.push(
    collection,
    vscode.workspace.onDidOpenTextDocument((d) => refresh(d)),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.contentChanges.length > 0) refresh(e.document, DEBOUNCE_MS);
    }),
    vscode.workspace.onDidCloseTextDocument((d) => {
      cancel(d.uri.toString());
      collection.delete(d.uri);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration("jfm")) return;
      reportedFailure = false;
      vscode.workspace.textDocuments.forEach((d) => refresh(d));
    }),
    vscode.commands.registerCommand("jfm.validate", async () => {
      const document = vscode.window.activeTextEditor?.document;
      if (document?.languageId !== "markdown") {
        void vscode.window.showInformationMessage("Open a Markdown file to validate it.");
        return;
      }
      reportedFailure = false;
      await validate(document);
    }),
    { dispose: () => [...new Set([...timers.keys(), ...running.keys()])].forEach(cancel) },
  );

  const comments = new Comments(context);
  new Previews(context, comments);
  registerWysiwyg(context, comments);
  registerTextInput(context);
  vscode.workspace.textDocuments.forEach((d) => refresh(d));
  return { comments };
}
