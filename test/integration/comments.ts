// Comments from a made-up store, shown in the text editor.
import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import type { Comments } from "../../src/comments/view";
import { canStore, PAGE, writeStore } from "../store";
import { inEditor, inPreview, inWorkbench } from "./webview";

export async function comments(jiraiya: string): Promise<void> {
  if (!canStore(jiraiya)) return console.log("SKIPPED: comments, which this jiraiya cannot store. Set JFM_TEST_JIRAIYA.");
  writeStore(process.env.JIRAIYA_STORE_DIR!, jiraiya);
  const extension = vscode.extensions.getExtension<{ comments: Comments }>("rust-works.jiraiya-vscode")!;
  const view = (await extension.activate()).comments;
  const folder = mkdtempSync(join(tmpdir(), "jfm-comments-"));
  try {
    const file = join(folder, "plan.md");
    writeFileSync(file, PAGE);
    const document = await vscode.workspace.openTextDocument(file);
    const editor = await vscode.window.showTextDocument(document);
    const shown = () =>
      view.threadsOn(document.uri).map((t) => `${document.getText(t.range)}|${t.comments.length}|${t.label}`).sort();
    const settles = async (expected: string[]) => {
      for (let i = 0; i < 100 && JSON.stringify(shown()) !== JSON.stringify(expected); i++) {
        await new Promise((done) => setTimeout(done, 100));
      }
      assert.deepEqual(shown(), expected);
    };
    const both = ["end of March|2|Made on v3", "the demo|1|Made on v3 · resolved"];
    await settles(both);
    const groups = () => view.getChildren().map((g) => view.getChildren(g).length);
    assert.deepEqual(groups(), [2, 1, 1, 1]);

    // They follow the text without being made anew, saved or not.
    const thread = view.threadsOn(document.uri)[0];
    const line = thread.range.start.line;
    await editor.edit((e) => e.insert(new vscode.Position(9, 0), "A new line.\n\n"));
    await settles(both);
    for (let i = 0; i < 50 && thread.range.start.line !== line + 2; i++) await new Promise((done) => setTimeout(done, 100));
    assert.equal(thread.range.start.line, line + 2);
    assert.ok(view.threadsOn(document.uri).includes(thread));

    // An open one at once, before it is placed anew.
    await vscode.commands.executeCommand("jfm.comments.show", "101");
    const open = thread.range.start.line;
    await editor.edit((e) => e.insert(new vscode.Position(9, 0), "Another.\n\n"));
    assert.equal(thread.range.start.line, open + 2);
    await settles(both);

    // One with no place opens at the top, and says why.
    await vscode.commands.executeCommand("jfm.comments.show", "105");
    const top = view.threadsOn(document.uri).find((t) => t.range.start.line === 0);
    assert.match(top?.label ?? "", /^(Not in this version|Place uncertain): “a paragraph since removed”/);

    // Without the page's ID there is nothing to show.
    const id = document.lineAt(3);
    assert.match(id.text, /^page_id/);
    await editor.edit((e) => e.delete(id.rangeIncludingLineBreak));
    await settles([]);
  } finally {
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * The sync command, with a jiraiya that answers for Confluence. All else is
 * the real one's, so the names and threads are those it gives.
 */
export async function syncing(jiraiya: string): Promise<void> {
  if (process.platform === "win32" || !canStore(jiraiya)) return;
  const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const until = async (what: string, test: () => unknown) => {
    for (let i = 0; i < 100; i++) {
      if (await test()) return;
      await sleep(100);
    }
    assert.fail(`${what}. Shown: ${String(await toasts())}`);
  };
  const toasts = () => inWorkbench("[...document.querySelectorAll('.notification-list-item')].map((e) => e.innerText).join(' / ')");
  const says = (text: RegExp) => until(`no message ${text}`, async () => text.test(String(await toasts())));
  // The pause is for VS Code, which pops up only a few messages within a second.
  const quiet = async () => {
    await vscode.commands.executeCommand("notifications.clearAll");
    await sleep(1000);
  };

  const extension = vscode.extensions.getExtension<{ comments: Comments }>("rust-works.jiraiya-vscode")!;
  const view = (await extension.activate()).comments;
  const folder = mkdtempSync(join(tmpdir(), "jfm-sync-"));
  const at = (name: string) => join(folder, name);
  const mode = (text: string) => writeFileSync(at("mode"), text);
  const config = vscode.workspace.getConfiguration("jfm");
  const before = config.inspect<string>("path")?.globalValue;
  try {
    writeFileSync(
      at("jiraiya"),
      `#!/bin/sh
case "$2 $3" in
  "sync "*) echo "$@" >> '${at("calls")}'
    case "$(cat '${at("mode")}')" in
      fail) echo "Error: no login for this site" >&2; exit 1;;
      hang) echo $$ > '${at("pid")}'; exec sleep 60;;
      *) echo '{"comments":6,"new_comments":[{},{}]}'; printf '%s\\n' "warning: x" "2 new file(s) in /r/.jiraiya/confluence, to be committed" >&2;;
    esac;;
  "user get") echo "$@" >> '${at("calls")}'
    echo '{"users":[{"account_id":"a1","display_name":"Ann Example","email":"ann@example.com"},{"account_id":"a2","error":"unknown"}]}';;
  *) exec '${jiraiya}' "$@";;
esac
`,
      { mode: 0o755 },
    );
    const calls = () => (existsSync(at("calls")) ? readFileSync(at("calls"), "utf8").trim().split("\n") : []);
    await config.update("path", at("jiraiya"), vscode.ConfigurationTarget.Global);
    const file = at("plan.md");
    writeFileSync(file, PAGE);
    const document = await vscode.workspace.openTextDocument(file);
    const editor = await vscode.window.showTextDocument(document);
    const authors = () => view.threadsOn(document.uri).flatMap((t) => t.comments.map((c) => c.author.name));
    await until("no threads", () => authors().length === 3);
    assert.ok(authors().every((a) => a.startsWith("Account …")));
    await quiet();

    // A failure is told in jiraiya's words, and what was there stays.
    mode("fail");
    await vscode.commands.executeCommand("jfm.comments.sync");
    await says(/not synced: no login for this site/);
    assert.equal(authors().length, 3);
    await quiet();

    // Stopping it stops jiraiya, and nothing is called an error. Asked for twice, it runs once.
    mode("hang");
    const sync = vscode.commands.executeCommand("jfm.comments.sync");
    await until("jiraiya was not started", () => existsSync(at("pid")) && readFileSync(at("pid"), "utf8").trim());
    const running = calls().length;
    await vscode.commands.executeCommand("jfm.comments.sync");
    assert.equal(calls().length, running);
    await says(/Copying comments from Confluence/);
    let stopped = false;
    void sync.then(() => (stopped = true));
    // A click is lost when VS Code draws the message anew at that moment.
    await until("the sync was not stopped", async () => {
      await inWorkbench(
        "[...document.querySelectorAll('.notification-list-item .monaco-button')].find((b) => b.innerText.trim() === 'Cancel')?.click()",
      );
      await sleep(200);
      return stopped;
    });
    const pid = Number(readFileSync(at("pid"), "utf8"));
    await until("jiraiya still runs", () => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    });
    await sleep(300);
    assert.doesNotMatch(String(await toasts()), /not synced/);
    await quiet();

    // Never with the queue, whatever the settings say. Names come with it, and nothing else of an account.
    mode("ok");
    await vscode.commands.executeCommand("jfm.comments.sync");
    await says(/6 comments: 2 new\. 2 new files in this repository.s \.jiraiya folder.* jiraiya gave a warning\./);
    assert.ok(calls().filter((c) => c.startsWith("confluence sync")).every((c) => c.includes("--no-send") && !/--send|--force/.test(c)));
    await until("no name", () => authors().filter((a) => a === "Ann Example").length === 2);
    assert.equal(authors().filter((a) => a.startsWith("Account …")).length, 1);
    await quiet();

    // The file does not say yet which page it is now.
    const count = calls().length;
    await editor.edit((e) => e.replace(document.lineAt(3).range, "page_id: '4243'"));
    await vscode.commands.executeCommand("jfm.comments.sync");
    await says(/page's ID was changed. Save the file first/);
    assert.equal(calls().length, count);
    await until("another page's comments", () => authors().length === 0);
  } finally {
    await quiet();
    await config.update("path", before, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The same comments in the preview and in the WYSIWYG editor. */
export async function commentsInViews(jiraiya: string): Promise<void> {
  if (!canStore(jiraiya)) return;
  const folder = mkdtempSync(join(tmpdir(), "jfm-views-"));
  const file = join(folder, "plan.md");
  writeFileSync(file, PAGE);
  const document = await vscode.workspace.openTextDocument(file);
  const becomes = async (inPage: typeof inPreview, expression: string, expected: unknown) => {
    let last: unknown;
    for (let i = 0; i < 100; i++) {
      last = await inPage(expression);
      if (JSON.stringify(last) === JSON.stringify(expected)) return;
      await new Promise((done) => setTimeout(done, 100));
    }
    assert.deepEqual(last, expected, expression);
  };
  const marked = "[...document.querySelectorAll('#content [data-thread]')].map((e) => e.className + '|' + e.textContent)";
  const both = ["thread|end of March", "thread resolved|the demo"];
  const box = "(document.getElementById('thread').hidden ? '' : [...document.querySelectorAll('#thread .comment-body')].map((e) => e.innerText.trim()).join('/'))";
  const below = "[...document.querySelectorAll('#threads .thread-group')].map((g) => g.querySelectorAll('.thread-card').length)";
  const click = (selector: string) => `(document.querySelector(${JSON.stringify(selector)}).click(), true)`;
  /** What holds in either. */
  const reads = async (inPage: typeof inPreview) => {
    await becomes(inPage, marked, both);
    await becomes(inPage, below, [1, 1, 1]);
    await becomes(inPage, "document.querySelector('#threads .comment-body').innerText.trim()", "Nice page overall");
    await inPage(click("#content .thread"));
    await becomes(inPage, box, "Is this still right?/Yes, it is.");
    await inPage(click("#content .thread.resolved"));
    await becomes(inPage, box, "Done");
    await inPage(click(".thread-close"));
    await becomes(inPage, box, "");
  };
  try {
    const editor = await vscode.window.showTextDocument(document);
    await vscode.commands.executeCommand("jfm.showPreviewToSide");
    await reads(inPreview);
    // An open thread stays open while the text is typed in, and on its words.
    await inPreview(click("#content .thread"));
    await editor.edit((e) => e.insert(new vscode.Position(9, 0), "The demo comes first.\n\n"));
    await becomes(inPreview, "document.querySelector('#content').innerText.includes('comes first')", true);
    assert.deepEqual(await inPreview(marked), both);
    await becomes(inPreview, box, "Is this still right?/Yes, it is.");
    await vscode.commands.executeCommand("workbench.action.closeEditorsInOtherGroups");
    await vscode.commands.executeCommand("undo");
    await vscode.commands.executeCommand("workbench.action.files.revert");

    await vscode.commands.executeCommand("jfm.openWysiwyg", document.uri);
    await reads(inEditor);
    // Chosen in the list, it is shown here and not in a text editor.
    await vscode.commands.executeCommand("jfm.comments.show", "105");
    await becomes(inEditor, "document.querySelector('.found .comment-body')?.innerText.trim()", "On words that are not here");
    await vscode.commands.executeCommand("jfm.comments.show", "101");
    await becomes(inEditor, box, "Is this still right?/Yes, it is.");
    assert.ok(vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputCustom);
    // Typing goes to the file, and nothing of the comments does.
    await inEditor(`(() => {
      const view = document.querySelector('.ProseMirror');
      view.focus();
      const text = document.querySelector('.ProseMirror p').firstChild;
      document.getSelection().collapse(text, 0);
      document.dispatchEvent(new Event('selectionchange'));
      return true;
    })()`);
    await new Promise((done) => setTimeout(done, 100));
    await inEditor("document.execCommand('insertText', false, 'Now: ')");
    await becomes(inEditor, box, "");
    assert.deepEqual(await inEditor(marked), both);
    for (let i = 0; i < 50 && document.getText() === PAGE; i++) await new Promise((done) => setTimeout(done, 100));
    assert.equal(document.getText(), PAGE.replace("The first release", "Now: The first release"));
    // Placed anew, they are the same.
    await new Promise((done) => setTimeout(done, 1500));
    assert.deepEqual(await inEditor(marked), both);
  } finally {
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    rmSync(folder, { recursive: true, force: true });
  }
}
