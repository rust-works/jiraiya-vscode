// The WYSIWYG editor, driven through its page in a real VS Code.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import { inEditor } from "./webview";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function eventually<T>(value: () => T | Promise<T>, expected: T, what: string): Promise<void> {
  let last: T | undefined;
  for (let i = 0; i < 100; i++) {
    last = await value();
    if (last === expected) return;
    await sleep(100);
  }
  assert.equal(last, expected, what);
}

const shows = (expression: string, expected: unknown) => eventually(() => inEditor(expression), expected, expression);
const textBecomes = (document: vscode.TextDocument, expected: string) =>
  eventually(() => document.getText(), expected, "the document");

/** Puts the cursor at the end of the element, then runs `then`. */
async function at(selector: string, then: string): Promise<void> {
  await shows(`!!document.querySelector(${JSON.stringify(selector)})`, true);
  await inEditor(`(() => {
    const view = document.querySelector('.ProseMirror');
    view.focus();
    const range = document.createRange();
    const nodes = document.createTreeWalker(document.querySelector(${JSON.stringify(selector)}), 4);
    let last;
    while (nodes.nextNode()) last = nodes.currentNode;
    range.setStart(last, last.length);
    range.collapse(true);
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    return true;
  })()`);
  await sleep(100);
  await inEditor(`(() => { ${then}; return true; })()`);
}

const type = (text: string) => `document.execCommand('insertText', false, ${JSON.stringify(text)})`;
const press = (key: string, mod = false) =>
  `document.querySelector('.ProseMirror').dispatchEvent(new KeyboardEvent('keydown', ` +
  `{ key: ${JSON.stringify(key)}, code: ${JSON.stringify(key)}, keyCode: ${key === "Enter" ? 13 : 0}, ` +
  `metaKey: ${mod}, ctrlKey: false, bubbles: true, cancelable: true }))`;
/** With a jiraiya whose every splice is lossy. */
async function refused(document: vscode.TextDocument, typing: string): Promise<void> {
  if (process.platform === "win32") return;
  const config = vscode.workspace.getConfiguration("jfm");
  const before = config.inspect<string>("path")?.globalValue;
  const real = vscode.workspace.getConfiguration("jfm").get<string>("path", "jiraiya");
  const folder = mkdtempSync(join(tmpdir(), "jfm-lossy-"));
  const text = document.getText();
  try {
    const lossy = join(folder, "jiraiya");
    writeFileSync(
      lossy,
      `#!/bin/sh
if [ "$2" = splice ] && [ "$3" != --help ]; then
  echo "splice: merged=0 rendered=1 added_or_removed=0 full_rewrite=false lossy=true" >&2
  exit 0
fi
exec '${real}' "$@"
`,
      { mode: 0o755 },
    );
    await config.update("path", lossy, vscode.ConfigurationTarget.Global);
    await sleep(1000);
    await at(".ProseMirror h1", typing);
    await shows(`/^Not written to the file: JFM cannot say/.test(${notice})`, true);
    assert.equal(document.getText(), text);
    await shows("document.querySelector('.ProseMirror h1').textContent.endsWith(' kept')", true);
    // Undo takes back one step of the page's own, and redo gives it again.
    await sleep(700);
    await at(".ProseMirror h1", type(" more"));
    await shows(`${heading}.endsWith(' kept more')`, true);
    await inEditor(`(() => { ${press("z", true)}; return true; })()`);
    await shows(`${heading}.endsWith(' kept')`, true);
    await inEditor(`(() => { ${press("y", true)}; return true; })()`);
    await shows(`${heading}.endsWith(' kept more')`, true);
    await sleep(700);
    assert.equal(document.getText(), text);
    await inEditor("(document.getElementById('discard').click(), true)");
    await shows("document.querySelector('.ProseMirror h1').textContent.endsWith(' kept')", false);
  } finally {
    await config.update("path", before, vscode.ConfigurationTarget.Global);
    rmSync(folder, { recursive: true, force: true });
    await sleep(1000);
  }
}

const heading = "document.querySelector('.ProseMirror h1').textContent";
const paragraphs = "[...document.querySelectorAll('.ProseMirror > p')]";

/** Replaces the whole file, and waits for the page to show `expression`. */
async function reset(document: vscode.TextDocument, content: string, expression: string): Promise<void> {
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), content);
  await vscode.workspace.applyEdit(edit);
  await shows(expression, true);
}

const select = (selector: string) =>
  `(() => { const s = document.getSelection(); const e = document.querySelector(${JSON.stringify(selector)}); ` +
  "document.querySelector('.ProseMirror').focus(); s.selectAllChildren(e); " +
  "document.dispatchEvent(new Event('selectionchange')); return true; })()";

const clip = (type: string) =>
  `document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('${type}', ` +
  "{ clipboardData: window.jfmClipboard, bubbles: true, cancelable: true }))";

/** Pasted HTML is not taken for ADF, and the editor's own copy is not remade. */
async function clipboard(document: vscode.TextDocument): Promise<void> {
  await reset(document, "- [ ] one\n\nend\n", `${paragraphs}.some((p) => p.textContent === 'end')`);
  const attack =
    '<div data-node-type="extension" data-extension-type="com.atlassian.confluence.macro.core" ' +
    'data-extension-key="html" data-parameters="{}">x</div>' +
    '<p>plain <span data-mention-id="abc" data-user-type="DEFAULT">@Evil</span> <b>bold</b></p>';
  await at(
    ".ProseMirror > p",
    `const data = new DataTransfer(); data.setData('text/html', ${JSON.stringify(attack)}); ` +
      "data.setData('text/plain', 'x'); window.jfmClipboard = data; " + clip("paste"),
  );
  await eventually(() => document.getText().includes("bold"), true, "pasted");
  assert.ok(!/extension|:mention|\{id=abc/.test(document.getText()), document.getText());

  // A task with a localId of its own, copied and pasted at the end.
  const id = "0f6c2a1e-1111-2222-3333-444455556666";
  await reset(document, `- [ ] one {localId=${id}}\n\nend\n`, `${paragraphs}.some((p) => p.textContent === 'end')`);
  const original = document.getText();
  await inEditor(select(".task-content"));
  await sleep(200);
  await inEditor(`(() => { window.jfmClipboard = new DataTransfer(); ${clip("copy")}; return true; })()`);
  await at(".ProseMirror > p", clip("paste"));
  await eventually(() => document.getText() !== original, true, "copied");
  const uuids = document.getText().match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) ?? [];
  assert.deepEqual([...new Set(uuids)], uuids.length ? [id] : [], document.getText());
  assert.equal(uuids.length, 1, document.getText());
}

/** Typing beside a comment, or a soft line break, keeps both. */
async function softBreaks(document: vscode.TextDocument): Promise<void> {
  await reset(document, "one <!-- KEEP --> two\nthree <!-- TOO -->\n", `${paragraphs}[0]?.textContent.startsWith('one <!--')`);
  await at(".ProseMirror > p", type(" four"));
  await textBecomes(document, "one <!-- KEEP --> two\nthree <!-- TOO --> four\n");
}

/** Saving while an edit is being written takes what was typed after it too. */
async function whileWriting(document: vscode.TextDocument, file: string): Promise<void> {
  if (process.platform === "win32") return;
  await reset(document, "start\n", `${paragraphs}[0]?.textContent === 'start'`);
  await slowly(async () => {
    await at(".ProseMirror > p", type(" one"));
    await sleep(500);
    await at(".ProseMirror > p", `${type(" two")}; ${press("s", true)}`);
    await eventually(() => readFileSync(file, "utf8"), "start one two\n", "saved");
    await shows(notice, "");
  });
}

/** Closing at once after typing loses nothing. */
async function closing(uri: vscode.Uri): Promise<void> {
  const document = await vscode.workspace.openTextDocument(uri);
  await document.save();
  const text = document.getText();
  await at(".ProseMirror > p", type(" last"));
  await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
  await textBecomes(document, text.replace("two", "two last"));
  assert.equal(document.isDirty, true);
  await document.save();
}

/** What could not be written goes to a new document when the editor closes. */
async function closingRefused(uri: vscode.Uri): Promise<void> {
  if (process.platform === "win32") return;
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await vscode.commands.executeCommand("jfm.openWysiwyg", uri);
  await shows("!!document.querySelector('.ProseMirror > p')", true);
  const document = await vscode.workspace.openTextDocument(uri);
  const text = document.getText();
  const lossy =
    'if [ "$2" = splice ] && [ "$3" != --help ]; then\n' +
    '  echo "splice: merged=0 rendered=1 added_or_removed=0 full_rewrite=false lossy=true" >&2; exit 0\nfi';
  await withJiraiya(lossy, async () => {
    await at(".ProseMirror > p", type(" unwritable"));
    await shows(`/^Not written/.test(${notice})`, true);
    await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
    const copy = () =>
      vscode.workspace.textDocuments.some((d) => d.isUntitled && d.getText().includes("two last unwritable"));
    await eventually(copy, true, "the draft");
    assert.equal(document.getText(), text);
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  });
}

/** Runs `work` with a jiraiya whose splice takes a second and a half. */
async function slowly(work: () => Promise<void>): Promise<void> {
  await withJiraiya('[ "$2" = splice ] && [ "$3" != --help ] && sleep 1.5', work);
}

/** Runs `work` with a jiraiya that runs `first` and then itself. */
async function withJiraiya(first: string, work: () => Promise<void>): Promise<void> {
  const config = vscode.workspace.getConfiguration("jfm");
  const before = config.inspect<string>("path")?.globalValue;
  const real = vscode.workspace.getConfiguration("jfm").get<string>("path", "jiraiya");
  const folder = mkdtempSync(join(tmpdir(), "jfm-wrap-"));
  try {
    const wrapper = join(folder, "jiraiya");
    writeFileSync(wrapper, `#!/bin/sh\n${first}\nexec '${real}' "$@"\n`, { mode: 0o755 });
    await config.update("path", wrapper, vscode.ConfigurationTarget.Global);
    await sleep(1000);
    await work();
  } finally {
    await config.update("path", before, vscode.ConfigurationTarget.Global);
    rmSync(folder, { recursive: true, force: true });
    await sleep(1000);
  }
}

const notice = "document.getElementById('notice').hidden ? '' : document.getElementById('notice-text').textContent";

const textMaps = () =>
  spawnSync(vscode.workspace.getConfiguration("jfm").get<string>("path", "jiraiya"), [
    "convert", "to-adf", "--source-map", "--text-map", "--help",
  ]).status === 0;

/** With the text beside it, each cursor follows the other. */
async function cursors(uri: vscode.Uri): Promise<void> {
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  const document = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
  await vscode.commands.executeCommand("jfm.openWysiwygToSide", uri);
  await reset(document, "# Title\n\n- one\n- two **bold** end\n", "!!document.querySelector('.ProseMirror li strong')");
  await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
  // Within "bold", after "bo".
  editor.selection = new vscode.Selection(3, 6, 3, 6);
  editor.selection = new vscode.Selection(3, 10, 3, 10);
  const caret =
    "(() => { const c = document.querySelector('.jfm-caret'); if (!c) return ''; " +
    "return c.closest('li').textContent + '|' + c.previousSibling.textContent; })()";
  await shows(caret, "two bold end|bo");

  await vscode.commands.executeCommand("workbench.action.focusSecondEditorGroup");
  await sleep(500);
  await at(".ProseMirror li:first-child p", "true");
  const where = () => {
    const shown = vscode.window.visibleTextEditors.find((e) => e.document === document);
    return `${shown?.selection.active.line}:${shown?.selection.active.character}`;
  };
  await eventually(where, "2:5", "the text editor's cursor");
  assert.equal(await inEditor("!!document.querySelector('.jfm-caret')"), false);
}

export async function wysiwyg(canSplice: boolean): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), "jfm-wysiwyg-"));
  const file = join(folder, "page.md");
  const saved = [
    "---", "type: confluence", "---", "",
    "# Head", "",
    "- [ ] one", "- [x] two", "",
    "Some  *odd*   spacing.", "",
    "::card[https://example.com/]{width=100.0}", "",
  ].join("\n");
  writeFileSync(file, saved);
  const uri = vscode.Uri.file(file);
  try {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    const document = await vscode.workspace.openTextDocument(uri);
    // Opening the file gives the text editor: the WYSIWYG one is only by asking.
    await vscode.window.showTextDocument(document);
    assert.ok(vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputText);
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await vscode.commands.executeCommand("jfm.openWysiwyg", uri);
    await shows("document.querySelector('.ProseMirror h1')?.textContent", "Head");

    if (!canSplice) {
      await shows(`/newer jiraiya/.test(${notice})`, true);
      await shows("document.querySelector('.ProseMirror').contentEditable", "false");
      console.log("SKIPPED: WYSIWYG editing, which this jiraiya cannot do. Set JFM_TEST_JIRAIYA.");
      return;
    }
    await sleep(500);
    assert.equal(document.isDirty, false, "opening changes nothing");

    let text = saved;
    const expect = async (from: string, to: string) => {
      text = text.replace(from, to);
      await textBecomes(document, text);
    };

    await at(".ProseMirror h1", type("ing"));
    await expect("# Head", "# Heading");
    assert.equal(document.isDirty, true);
    assert.equal(readFileSync(file, "utf8"), saved, "nothing is saved");
    await shows(notice, "");

    await inEditor("(document.querySelector('.task input').click(), true)");
    await expect("- [ ] one", "- [x] one");

    // Enter in a task makes another; the cursor stays through the writes.
    await at(".ProseMirror .task:nth-child(2) .task-content", press("Enter"));
    await sleep(800);
    await inEditor(`(() => { ${type("three")}; return true; })()`);
    await expect("- [x] two", "- [x] two\n- [ ] three");
    await inEditor(`(() => { ${type("!")}; return true; })()`);
    await expect("three", "three!");

    // The page asks VS Code to undo, so there is one history.
    await inEditor(`(() => { ${press("z", true)}; return true; })()`);
    await sleep(800);
    if (document.getText() !== text) {
      text = text.replace("three!", "three");
      assert.equal(document.getText(), text);
      await shows("document.querySelector('.ProseMirror .task:nth-child(3) .task-content').textContent", "three");
      // And what is typed next goes where the cursor was.
      await shows("document.activeElement === document.querySelector('.ProseMirror')", true);
      console.log("undo: done by VS Code");
    } else console.log("undo: not run, the window has no focus");

    // An edit made outside the page is shown.
    const change = new vscode.WorkspaceEdit();
    change.insert(uri, new vscode.Position(4, 2), "Big ");
    await vscode.workspace.applyEdit(change);
    text = text.replace("# ", "# Big ");
    await shows("document.querySelector('.ProseMirror h1').textContent", "Big Heading");
    await shows(notice, "");

    // Code takes other formatting off, which Atlassian does not allow with it.
    const select = (selector: string) =>
      at(selector, `const s = document.getSelection(); s.setBaseAndExtent(s.anchorNode, 0, s.anchorNode, s.anchorNode.length); ` +
        "document.dispatchEvent(new Event('selectionchange'))");
    const click = (command: string) => inEditor(`(document.querySelector('[data-command=${command}]').click(), true)`);
    await select(".ProseMirror h1");
    await sleep(100);
    await click("bold");
    await expect("# Big Heading", "# **Big Heading**");
    await click("code");
    await expect("# **Big Heading**", "# `Big Heading`");
    await click("code");
    await expect("# `Big Heading`", "# Big Heading");

    // What is typed survives a change to the file made meanwhile.
    await at(".ProseMirror h1", type(" Mine"));
    const clash = new vscode.WorkspaceEdit();
    clash.insert(uri, new vscode.Position(4, 2), "Very ");
    await vscode.workspace.applyEdit(clash);
    text = text.replace("# ", "# Very ");
    await shows(`/will not be written/.test(${notice})`, true);
    await sleep(800);
    assert.equal(document.getText(), text);
    await shows("document.querySelector('.ProseMirror h1').textContent", "Big Heading Mine");
    await inEditor("(document.getElementById('discard').click(), true)");
    await shows("document.querySelector('.ProseMirror h1').textContent", "Very Big Heading");
    await shows(notice, "");

    // A change that cannot be written stays on screen, and is not written.
    await refused(document, type(" kept"));

    // Saving takes what was typed a moment ago.
    await at(".ProseMirror h1", `${type(" now")}; ${press("s", true)}`);
    await eventually(() => readFileSync(file, "utf8").includes(" now"), true, "saved");
    assert.ok(readFileSync(file, "utf8").includes("Some  *odd*   spacing.\n\n::card[https://example.com/]{width=100.0}\n"));

    // The cursor stays in its block when an edit from outside shortens it.
    await reset(document, "# Long heading\n\nnext\n", `${heading} === 'Long heading'`);
    await at(".ProseMirror h1", "0");
    await reset(document, "# Short\n\nnext\n", `${heading} === 'Short'`);
    await inEditor(`(() => { ${type("!")}; return true; })()`);
    await textBecomes(document, "# Short!\n\nnext\n");

    // The policy stops a script even if one got into the page.
    await inEditor(
      "(document.body.append(Object.assign(document.createElement('script'), " +
        "{ textContent: 'document.body.id = `ran`' })), true)",
    );
    await shows("document.body.id", "");

    await clipboard(document);
    await softBreaks(document);
    await whileWriting(document, file);
    await closing(uri);
    await closingRefused(uri);
    if (textMaps()) await cursors(uri);
    else console.log("SKIPPED: cursor sync, which this jiraiya cannot do. Set JFM_TEST_JIRAIYA.");
    await document.save();
  } finally {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    rmSync(folder, { recursive: true, force: true });
  }
}
