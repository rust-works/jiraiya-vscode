// Runs inside VS Code, against the `jiraiya` that is installed.
import { strict as assert } from "node:assert";
import * as vscode from "vscode";

async function diagnosticsFor(uri: vscode.Uri, count: number): Promise<vscode.Diagnostic[]> {
  for (let i = 0; i < 100; i++) {
    const found = vscode.languages.getDiagnostics(uri).filter((d) => d.source === "jiraiya");
    if (found.length === count) return found;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.fail(`expected ${count} problems: ${JSON.stringify(vscode.languages.getDiagnostics(uri))}`);
}

export async function run(): Promise<void> {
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
