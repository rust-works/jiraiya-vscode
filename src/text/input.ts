// The text editor's `/` menu, `//` for a date, and formatting shortcuts, in
// JFM files. The setting `jfm.textEditorInput` turns all of them off.
import * as vscode from "vscode";
import { isJfm } from "../diagnostics";
import { inCodeOrFrontmatter, inserts, setPrefix, slashAt, toggleWrap } from "./inserts";

function enabled(document: vscode.TextDocument): boolean {
  return (
    document.languageId === "markdown" &&
    vscode.workspace.getConfiguration("jfm", document).get<boolean>("textEditorInput", true) &&
    isJfm(document.getText())
  );
}

/** Today, as `yyyy-mm-dd`, where the user is. */
function today(): string {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

const linesBefore = (document: vscode.TextDocument, line: number) =>
  Array.from({ length: line }, (_, i) => document.lineAt(i).text);

const menu: vscode.CompletionItemProvider = {
  provideCompletionItems(document, position) {
    if (!enabled(document)) return undefined;
    const before = document.lineAt(position.line).text.slice(0, position.character);
    const slash = slashAt(before);
    if (slash === undefined || inCodeOrFrontmatter(linesBefore(document, position.line))) return undefined;
    const range = new vscode.Range(position.line, slash, position.line, position.character);
    const alone = !before.slice(0, slash).trim();
    return inserts(today()).map((insert, index) => {
      const item = new vscode.CompletionItem(insert.title, vscode.CompletionItemKind.Snippet);
      item.detail = `/${insert.words[0]}`;
      item.filterText = insert.words.map((w) => `/${w}`).join(" ");
      item.sortText = String(index).padStart(3, "0");
      item.range = range;
      // A block typed after text goes to a paragraph of its own.
      item.insertText = new vscode.SnippetString((insert.block && !alone ? "\n\n" : "") + insert.snippet);
      return item;
    });
  },
};

/** Turns the second of two typed slashes into today's date. */
async function slashes(event: vscode.TextDocumentChangeEvent): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const [change] = event.contentChanges;
  // Not on undo, which puts the slashes back to be kept.
  if (!editor || editor.document !== event.document || event.reason !== undefined) return;
  if (event.contentChanges.length !== 1 || change.text !== "/" || change.rangeLength !== 0) return;
  const { line, character } = change.range.start;
  const before = event.document.lineAt(line).text.slice(0, character + 1);
  if (!/(^|\s)\/\/$/.test(before) || !enabled(event.document)) return;
  if (inCodeOrFrontmatter(linesBefore(event.document, line))) return;
  await editor.edit((edit) =>
    edit.replace(new vscode.Range(line, character - 1, line, character + 1), `:date[${today()}]`),
  );
}

async function wrap(editor: vscode.TextEditor, open: string, close: string): Promise<void> {
  const { document, selections } = editor;
  const empty = selections.every((s) => s.isEmpty);
  if (empty) {
    // With nothing selected, the cursor goes between the two.
    await editor.insertSnippet(new vscode.SnippetString(`${open.replace(/\$/g, "\\$")}$0${close.replace(/[$}]/g, "\\$&")}`));
    return;
  }
  await editor.edit((edit) => {
    for (const selection of selections) {
      if (!selection.isEmpty) edit.replace(selection, toggleWrap(document.getText(selection), open, close));
    }
  });
}

async function prefix(editor: vscode.TextEditor, kind: Parameters<typeof setPrefix>[1]): Promise<void> {
  const { document, selection } = editor;
  // A selection that ends at the start of a line does not take that line in.
  const last =
    selection.end.character === 0 && selection.end.line > selection.start.line
      ? selection.end.line - 1
      : selection.end.line;
  const range = new vscode.Range(selection.start.line, 0, last, document.lineAt(last).text.length);
  const lines = document.getText(range).split(/\r?\n/);
  const eol = document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  await editor.edit((edit) => edit.replace(range, setPrefix(lines, kind).join(eol)));
}

export function registerTextInput(context: vscode.ExtensionContext): void {
  /** So that the keys are only taken in a JFM file. */
  const mark = () => {
    const document = vscode.window.activeTextEditor?.document;
    void vscode.commands.executeCommand("setContext", "jfm.textInput", !!document && enabled(document));
  };
  const command = (name: string, run: (editor: vscode.TextEditor) => Thenable<unknown>) =>
    vscode.commands.registerCommand(`jfm.text.${name}`, () => {
      const editor = vscode.window.activeTextEditor;
      return editor && enabled(editor.document) ? run(editor) : undefined;
    });
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider({ language: "markdown" }, menu, "/"),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document !== vscode.window.activeTextEditor?.document || e.contentChanges.length === 0) return;
      // Only an edit near the top can make a file JFM, or stop it being so.
      if (e.contentChanges.some((c) => c.range.start.line < 30)) mark();
      void slashes(e);
    }),
    vscode.window.onDidChangeActiveTextEditor(mark),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("jfm.textEditorInput")) mark();
    }),
    command("bold", (e) => wrap(e, "**", "**")),
    command("italic", (e) => wrap(e, "*", "*")),
    command("underline", (e) => wrap(e, "[", "]{underline}")),
    command("strike", (e) => wrap(e, "~~", "~~")),
    command("code", (e) => wrap(e, "`", "`")),
    ...[0, 1, 2, 3, 4, 5, 6].map((n) => command(n ? `heading${n}` : "paragraph", (e) => prefix(e, n))),
    command("bulletList", (e) => prefix(e, "bullet")),
    command("orderedList", (e) => prefix(e, "ordered")),
    command("quote", (e) => prefix(e, "quote")),
    command("table", (e) =>
      e.insertSnippet(new vscode.SnippetString(inserts(today()).find((i) => i.title === "Table")!.snippet)),
    ),
  );
  mark();
}
