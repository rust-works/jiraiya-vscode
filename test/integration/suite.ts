// Runs inside VS Code, against the `jiraiya` that is installed.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import { comments, commentsInViews, syncing } from "./comments";
import { images } from "./images";
import { wysiwyg } from "./wysiwyg";
import { inPreview } from "./webview";

async function diagnosticsFor(uri: vscode.Uri, count: number): Promise<vscode.Diagnostic[]> {
  for (let i = 0; i < 100; i++) {
    const found = vscode.languages.getDiagnostics(uri).filter((d) => d.source === "jiraiya");
    if (found.length === count) return found;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.fail(`expected ${count} problems: ${JSON.stringify(vscode.languages.getDiagnostics(uri))}`);
}

export async function run(): Promise<void> {
  const config = vscode.workspace.getConfiguration("jfm");
  if (process.env.JFM_TEST_JIRAIYA) {
    await config.update("path", process.env.JFM_TEST_JIRAIYA, vscode.ConfigurationTarget.Global);
  }
  await validates();
  await textInput();
  await comments(jiraiya());
  await syncing(jiraiya());
  await commentsInViews(jiraiya());
  await previews();
  await withOldJiraiya();
  await wysiwyg(canSplice());
  if (canSplice()) await images();
  if (canEdit()) await edits();
  else console.log("SKIPPED: editing, which this jiraiya cannot do. Set JFM_TEST_JIRAIYA.");
}

/** The text editor's `/` menu, `//` and commands, and the setting that stops them. */
async function textInput(): Promise<void> {
  const header = "---\ntype: jira\nkey: A-1\n---\n";
  const document = await vscode.workspace.openTextDocument({ language: "markdown", content: header + "\n" });
  const editor = await vscode.window.showTextDocument(document);
  const config = vscode.workspace.getConfiguration("jfm");
  const end = () => document.positionAt(document.getText().length);
  const reset = async (line: string) => {
    await editor.edit((e) => e.replace(new vscode.Range(4, 0, document.lineCount, 0), line));
    editor.selection = new vscode.Selection(end(), end());
  };
  const offered = async () => {
    const list = await vscode.commands.executeCommand<vscode.CompletionList>(
      "vscode.executeCompletionItemProvider", document.uri, end());
    return list.items.filter((i) => i.label === "Info panel").length;
  };
  const after = () => document.getText().slice(header.length);
  // As typing does: the window may not have the focus that `type` needs.
  const slash = () => editor.edit((e) => e.insert(end(), "/"));
  const settle = () => new Promise((done) => setTimeout(done, 300));
  try {
    await reset("/pan");
    assert.equal(await offered(), 1);
    await reset("and/or");
    assert.equal(await offered(), 0);

    await reset("due /");
    await slash();
    await settle();
    assert.match(after(), /^due :date\[\d{4}-\d\d-\d\d\]$/);
    await vscode.commands.executeCommand("undo");
    await settle();
    // Only if the window has the focus does VS Code undo.
    if (vscode.window.state.focused) assert.equal(after(), "due //");

    await reset("word");
    editor.selection = new vscode.Selection(4, 0, 4, 4);
    await vscode.commands.executeCommand("jfm.text.bold");
    assert.equal(after(), "**word**");
    await vscode.commands.executeCommand("jfm.text.heading2");
    assert.equal(after(), "## **word**");

    await config.update("textEditorInput", false, vscode.ConfigurationTarget.Global);
    await reset("/pan");
    assert.equal(await offered(), 0);
    await reset("due /");
    await slash();
    await settle();
    assert.equal(after(), "due //");
  } finally {
    await config.update("textEditorInput", undefined, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  }
}

const jiraiya = () => vscode.workspace.getConfiguration("jfm").get<string>("path", "jiraiya");

function canEdit(): boolean {
  const run = spawnSync(jiraiya(), ["convert", "to-adf", "--source-map"], { input: "x" });
  return run.status === 0;
}

function canSplice(): boolean {
  return spawnSync(jiraiya(), ["convert", "splice", "--help"]).status === 0;
}

async function closeAll(): Promise<void> {
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  for (let i = 0; i < 50 && (await inPreview("true")); i++) {
    await new Promise((done) => setTimeout(done, 100));
  }
}

async function open(document: vscode.TextDocument): Promise<void> {
  await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
  await vscode.commands.executeCommand("jfm.showPreviewToSide");
}

/** A jiraiya from before `--source-map` previews, and offers no editing. */
async function withOldJiraiya(): Promise<void> {
  if (process.platform === "win32") return;
  await closeAll();
  const folder = mkdtempSync(join(tmpdir(), "jfm-old-"));
  const real = jiraiya();
  const config = vscode.workspace.getConfiguration("jfm");
  const before = config.inspect<string>("path")?.globalValue;
  try {
    const old = join(folder, "jiraiya");
    writeFileSync(
      old,
      `#!/bin/sh
for a in "$@"; do
  [ "$a" = --source-map ] && { echo "error: unexpected argument '--source-map' found" >&2; exit 2; }
done
exec '${real}' "$@"
`,
      { mode: 0o755 },
    );
    await config.update("path", old, vscode.ConfigurationTarget.Global);
    await open(await vscode.workspace.openTextDocument({ language: "markdown", content: "- [ ] old\n" }));
    await previewShows("document.querySelector('.task input')?.disabled", true);
    await previewShows("document.querySelectorAll('[data-block]').length", 0);
  } finally {
    await config.update("path", before, vscode.ConfigurationTarget.Global);
    rmSync(folder, { recursive: true, force: true });
  }
}

async function textBecomes(document: vscode.TextDocument, expected: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (document.getText() === expected) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.equal(document.getText(), expected);
}

/** Runs `code` in the preview once `selector` is there, and there is editing. */
async function act(selector: string, code: string): Promise<void> {
  await previewShows(`!!document.querySelector('.editable') && !!document.querySelector(${JSON.stringify(selector)})`, true);
  await inPreview(`(((e) => { ${code} })(document.querySelector(${JSON.stringify(selector)})), true)`);
}

const pause = () => new Promise((done) => setTimeout(done, 1000));
const dblclick = (selector: string) =>
  `document.querySelector('${selector}').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));`;
const cancel = "document.getElementById('editor-cancel').click();";

/** What is typed is not lost, and an edit keeps to its block. */
async function dialogs(): Promise<void> {
  await closeAll();
  const content = "First\n\nSecond :status[S]{color=blue}\n\nThird\n";
  const document = await vscode.workspace.openTextDocument({ language: "markdown", content });
  await open(document);
  const before = document.getText();
  const draft = "document.getElementById('editor-source').value";

  // Nothing replaces a changed draft.
  await act('[data-block="0"]', dblclick('[data-block="0"]'));
  await previewShows(draft, "First");
  await act("#editor-source", set("editor-source", "Mine"));
  await act('[data-block="2"]', dblclick('[data-block="2"]'));
  await act('[data-status="0"]', "e.click();");
  await act('[data-block="2"]', "e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));");
  await pause();
  await previewShows(draft, "Mine");
  await previewShows("document.getElementById('editor-source').hidden", false);

  // Nor does a source that arrives late.
  await act("#editor-cancel", "e.click();");
  await act('[data-status="0"]', dblclick('[data-block="2"]') + "e.click();" + set("editor-text", "Typed"));
  await pause();
  await previewShows("document.getElementById('editor-source').hidden", true);
  await previewShows("document.getElementById('editor-text').value", "Typed");

  // A result closes only the dialog that asked for it.
  await act(
    "#editor-text",
    submit + cancel + "document.querySelector('[data-status]').click();" + set("editor-text", "Next"),
  );
  await textBecomes(document, before.replace("[S]", "[Typed]"));
  await pause();
  await previewShows("document.getElementById('editor').hidden", false);
  await previewShows("document.getElementById('editor-text').value", "Next");
  await act("#editor-cancel", "e.click();");

  // An open fence or container would take in what follows.
  const changed = document.getText();
  await act('[data-block="0"]', dblclick('[data-block="0"]'));
  await previewShows(draft, "First");
  for (const source of ["```", ":::panel{type=info}\nx"]) {
    await act("#editor-source", set("editor-source", source));
    await previewShows("document.querySelector('#editor [type=submit]').disabled", false);
    await inPreview(`((${"() => {" + submit + "}"})(), true)`);
    await previewShows("document.getElementById('editor-failure').hidden", false);
    assert.equal(document.getText(), changed, source);
  }
  await act("#editor-source", set("editor-source", "One\n\nTwo"));
  await inPreview(`((${"() => {" + submit + "}"})(), true)`);
  const eol = document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  await textBecomes(document, changed.replace("First", `One${eol}${eol}Two`));
  await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
  await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
}

const submit = "document.getElementById('editor').requestSubmit();";
const set = (id: string, value: string) =>
  `const f = document.getElementById('${id}'); f.value = ${JSON.stringify(value)}; ` +
  "f.dispatchEvent(new Event('input', { bubbles: true }));";

async function edits(): Promise<void> {
  await closeAll();
  const folder = mkdtempSync(join(tmpdir(), "jfm-edit-"));
  try {
    // A CRLF file.
    const file = join(folder, "page.md");
    const saved = [
      "---", "type: confluence", "---", "",
      "# Head", "",
      "- [ ] one", "- [x] two", "",
      "State :status[Open]{color=blue} today.", "",
      "Last  *paragraph*.", "",
    ].join("\r\n");
    writeFileSync(file, saved);
    const document = await vscode.workspace.openTextDocument(file);
    await open(document);
    let text = saved;
    const expect = async (from: string, to: string) => {
      text = text.replace(from, to);
      await textBecomes(document, text);
    };

    await act('[data-task="0"]', "e.click();");
    await expect("- [ ] one", "- [x] one");
    assert.equal(document.isDirty, true);
    assert.equal(readFileSync(file, "utf8"), saved, "nothing is saved");
    await previewShows("document.querySelector('[data-task=\"0\"]').checked", true);
    await act('[data-task="1"]', "e.click();");
    await expect("- [x] two", "- [ ] two");

    // Undo is not tried here: VS Code's command does nothing in a window that
    // does not have the system's focus, as a test window may not.

    await act('[data-status="0"]', "e.click();");
    await act("#editor-text", set("editor-text", "Done"));
    await act("#editor-color", set("editor-color", "green"));
    await inPreview(`((${"() => {" + submit + "}"})(), true)`);
    await expect(":status[Open]{color=blue}", ":status[Done]{color=green}");
    await previewShows("document.getElementById('editor').hidden", true);

    await act('[data-block="3"]', "e.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));");
    await previewShows("document.getElementById('editor-source').value", "Last  *paragraph*.");
    await act("#editor-source", set("editor-source", "New **end**.\n\n- with a list\n"));
    await inPreview(`((${"() => {" + submit + "}"})(), true)`);
    await expect("Last  *paragraph*.", "New **end**.\r\n\r\n- with a list");

    // Source that cannot be converted stays in the dialog.
    await act('[data-block="0"]', "e.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));");
    await previewShows("document.getElementById('editor-source').value", "# Head");
    await act("#editor-source", set("editor-source", "x :date[soon]"));
    await inPreview(`((${"() => {" + submit + "}"})(), true)`);
    await previewShows("document.getElementById('editor-failure').hidden", false);
    assert.equal(document.getText(), text);

    // The document changes under the open dialog, so it is refused.
    const change = new vscode.WorkspaceEdit();
    change.insert(document.uri, new vscode.Position(4, 6), "ing");
    await vscode.workspace.applyEdit(change);
    text = text.replace("# Head", "# Heading");
    await previewShows("document.querySelector('h1[id]').textContent", "Heading");
    await act("#editor-source", set("editor-source", "# Mine"));
    await inPreview(`((${"() => {" + submit + "}"})(), true)`);
    await previewShows("/has changed/.test(document.getElementById('editor-failure').textContent)", true);
    assert.equal(document.getText(), text);
    await previewShows("document.getElementById('editor-source').value", "# Mine");
    await act("#editor-cancel", "e.click();");
    assert.equal(readFileSync(file, "utf8"), saved, "nothing is saved");
    await document.save();

    await dialogs();

    // An untitled document.
    await closeAll();
    const untitled = await vscode.workspace.openTextDocument({ language: "markdown", content: "- [ ] new\n" });
    await open(untitled);
    await act('[data-task="0"]', "e.click();");
    await textBecomes(untitled, untitled.eol === vscode.EndOfLine.CRLF ? "- [x] new\r\n" : "- [x] new\n");
    await vscode.commands.executeCommand("workbench.action.files.revert");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Waits until `expression` in the preview gives `expected`. */
async function previewShows(expression: string, expected: unknown): Promise<void> {
  let value: unknown;
  for (let i = 0; i < 100; i++) {
    value = await inPreview(expression);
    if (value === expected) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.fail(`${expression} is ${JSON.stringify(value)}, not ${JSON.stringify(expected)}`);
}

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function previews(): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), "jfm-page-"));
  try {
    mkdirSync(join(folder, "docs"));
    writeFileSync(join(folder, "docs", "in.png"), PIXEL);
    writeFileSync(join(folder, "out.png"), PIXEL);
    const file = join(folder, "docs", "page.md");
    const header = '---\ntype: confluence\ntitle: "My page"\n---\n\n';
    writeFileSync(file, header + "# Saved\n");
    const document = await vscode.workspace.openTextDocument(file);
    const editor = await vscode.window.showTextDocument(document);
    const replace = (body: string) =>
      editor.edit((e) => e.replace(new vscode.Range(5, 0, document.lineCount, 0), body));

    await vscode.commands.executeCommand("jfm.showPreviewToSide");
    await previewShows("document.querySelector('.page-title').textContent", "My page");
    await previewShows("document.querySelector('h1[id]').textContent", "Saved");
    assert.equal(vscode.window.activeTextEditor?.document, document, "the editor keeps the focus");

    // The unsaved buffer, with an `expand` that validation refuses in a `panel`.
    const body =
      ":::panel{type=info}\n:::expand{title=E}\nInside\n:::\n:::\n\n" +
      ":span[red]{color=#ff0000} <img src=x onerror=alert(1)>\n\n" +
      "![in](in.png)\n\n![out](../out.png)\n";
    await replace(body);
    await previewShows("document.querySelector('.panel-info details p').textContent", "Inside");
    await previewShows("getComputedStyle(document.querySelector('.panel-info')).display", "flex");
    await previewShows("document.querySelector('.colored').style.getPropertyValue('--fg')", "#ff0000");
    // Only the image beside the document loads, and the text made no element.
    await previewShows("[...document.images].map((i) => i.naturalWidth).join()", "1");
    await previewShows("document.querySelector('.file-detail').textContent", "../out.png");

    // An open expand stays open, and the page stays as it was after an error.
    await inPreview("(document.querySelector('details').open = true)");
    await replace(body + "\nAfter\n");
    await previewShows("document.querySelector('#content > p:last-child').textContent", "After");
    await previewShows("document.querySelector('details').open", true);
    await replace("x :date[soon]\n");
    await previewShows("document.getElementById('error').hidden", false);
    await previewShows("/^Line 6: .*:date/.test(document.getElementById('error').textContent)", true);
    await previewShows("document.querySelector('#content > p:last-child').textContent", "After");
    await replace("Fixed\n");
    await previewShows("document.getElementById('error').hidden", true);
    await previewShows("document.querySelector('#content > p').textContent", "Fixed");

    // The policy stops a script even if one got into the page.
    await inPreview(
      "(document.body.append(Object.assign(document.createElement('script'), " +
        "{ textContent: 'document.body.id = `ran`' })), true)",
    );
    await previewShows("document.body.id", "");

    // Asking again shows the same preview, and does not open a second one.
    const tabs = () =>
      vscode.window.tabGroups.all
        .flatMap((g) => g.tabs)
        .filter((t) => t.input instanceof vscode.TabInputWebview).length;
    await vscode.commands.executeCommand("jfm.showPreviewToSide");
    assert.equal(tabs(), 1);
    await document.save();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function validates(): Promise<void> {
  const header = "---\ntype: confluence\n---\n\n";
  const document = await vscode.workspace.openTextDocument({
    language: "markdown",
    content: header + ":::panel{type=info bogus=1}\nx\n:::\n",
  });
  const editor = await vscode.window.showTextDocument(document);

  const [warning] = await diagnosticsFor(document.uri, 1);
  assert.equal(warning.severity, vscode.DiagnosticSeverity.Warning);
  assert.equal(warning.range.start.line, 4);

  const replace = (content: string) =>
    editor.edit((e) =>
      e.replace(new vscode.Range(0, 0, document.lineCount, 0), content),
    );

  await replace(header + ":::panel{type=info}\nx\n:::\n");
  await diagnosticsFor(document.uri, 0);

  await replace(header + "x :date[soon]\n");
  const [error] = await diagnosticsFor(document.uri, 1);
  assert.equal(error.severity, vscode.DiagnosticSeverity.Error);
  assert.equal(error.range.start.line, 4);

  // Ordinary Markdown is left alone until asked.
  await replace("x :date[soon]\n");
  await diagnosticsFor(document.uri, 0);
  await vscode.commands.executeCommand("jfm.validate");
  await diagnosticsFor(document.uri, 1);
}
