// Comments from a made-up store, shown in the text editor.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import type { Comments } from "../../src/comments/view";
import { canStore, PAGE, writeStore } from "../store";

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
