// Local images in the WYSIWYG editor, and the setting that stops them.
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import { inEditor } from "./webview";

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

export async function images(): Promise<void> {
  const shows = async (expression: string, expected: unknown) => {
    let last: unknown;
    for (let i = 0; i < 100; i++) {
      last = await inEditor(expression);
      if (last === expected) return;
      await new Promise((done) => setTimeout(done, 100));
    }
    assert.equal(last, expected, expression);
  };
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  const folder = mkdtempSync(join(tmpdir(), "jfm-images-"));
  const config = vscode.workspace.getConfiguration("jfm");
  try {
    mkdirSync(join(folder, "docs"));
    writeFileSync(join(folder, "docs", "in.png"), PIXEL);
    writeFileSync(join(folder, "out.png"), PIXEL);
    const file = join(folder, "docs", "page.md");
    const text =
      "---\ntype: confluence\ntitle: Images\n---\n\nText\n\n![in](in.png){width=40}\n\n![gone](gone.png)\n\n![out](../out.png)\n\n![at](attachment:a.png)\n";
    writeFileSync(file, text);
    await vscode.commands.executeCommand("vscode.openWith", vscode.Uri.file(file), "jfm.wysiwyg");
    // The one beside the document loads, one that is missing says so, and the rest are only labelled.
    await shows("[...document.querySelectorAll('.ProseMirror .media img')].map((i) => i.naturalWidth).join()", "1");
    await shows("document.querySelectorAll('.ProseMirror .media').length", 4);
    await shows("/Image not found: gone/.test(document.querySelector('.ProseMirror').textContent)", true);

    await config.update("images", "none", vscode.ConfigurationTarget.Global);
    await shows("document.querySelectorAll('.ProseMirror .media img').length", 0);
    await config.update("images", "local", vscode.ConfigurationTarget.Global);
    await shows("document.querySelectorAll('.ProseMirror .media img').length", 1);
    assert.equal(readFileSync(file, "utf8"), text);
    assert.ok(!vscode.workspace.textDocuments.find((d) => d.uri.fsPath === file)?.isDirty);
  } finally {
    await config.update("images", undefined, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    rmSync(folder, { recursive: true, force: true });
  }
}
