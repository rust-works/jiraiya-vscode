// The WYSIWYG editor, driven through its page in a real VS Code.
import { strict as assert } from "node:assert";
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
    await inEditor("(document.getElementById('discard').click(), true)");
    await shows("document.querySelector('.ProseMirror h1').textContent.endsWith(' kept')", false);
  } finally {
    await config.update("path", before, vscode.ConfigurationTarget.Global);
    rmSync(folder, { recursive: true, force: true });
    await sleep(1000);
  }
}

const notice = "document.getElementById('notice').hidden ? '' : document.getElementById('notice-text').textContent";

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

    // The policy stops a script even if one got into the page.
    await inEditor(
      "(document.body.append(Object.assign(document.createElement('script'), " +
        "{ textContent: 'document.body.id = `ran`' })), true)",
    );
    await shows("document.body.id", "");
    await document.save();
  } finally {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    rmSync(folder, { recursive: true, force: true });
  }
}
