// Runs inside VS Code, against the `jiraiya` that is installed.
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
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
  await validates();
  await previews();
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
