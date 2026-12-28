import { runToAdf } from "../convert";
import { AdfNode, esc, renderAdf } from "../render";
import { readable } from "./model";

/**
 * A comment's JFM as HTML. Nothing is loaded to show it: others wrote it, and
 * an image would tell them that it was read.
 */
export async function bodyHtml(command: string, body: string | null, signal: AbortSignal): Promise<string> {
  if (body === null) return "<p><em>(text not stored)</em></p>";
  try {
    const run = await runToAdf(command, body, signal, { validate: false });
    if (run.exitCode === 0) return renderAdf(JSON.parse(run.stdout) as AdfNode, { remoteImages: false });
  } catch {
    // Its words can still be shown.
  }
  return `<p>${esc(readable(body))}</p>`;
}
