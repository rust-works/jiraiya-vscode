// Which images may be shown, as `jfm.images` says, and where they load from.
import * as vscode from "vscode";
import { AdfNode, imageSource, RenderOptions } from "./render";

/** The folder that a document's local images may come from, if it has one. */
export function imageRoot(document: vscode.Uri): vscode.Uri | undefined {
  if (document.scheme === "untitled") return undefined;
  return vscode.workspace.getWorkspaceFolder(document)?.uri ?? vscode.Uri.joinPath(document, "..");
}

export function imageOptions(
  document: vscode.Uri,
  webview: vscode.Webview,
  root: vscode.Uri | undefined,
): Pick<RenderOptions, "remoteImages" | "resolveImage"> {
  const mode = vscode.workspace.getConfiguration("jfm", document).get<string>("images", "all");
  const local = mode === "all" || mode === "local";
  return {
    remoteImages: mode === "all" || mode === "remote",
    resolveImage: (path) => {
      if (!local || !root) return undefined;
      const uri = vscode.Uri.joinPath(document, "..", path);
      const folder = root.path.endsWith("/") ? root.path : `${root.path}/`;
      return uri.path.startsWith(folder) ? webview.asWebviewUri(uri).toString() : undefined;
    },
  };
}

/** For each image in `adf` that may be shown, by the address the document gives. */
export function imageSources(adf: AdfNode, options: RenderOptions): Record<string, string> {
  const found: Record<string, string> = {};
  const visit = (node: AdfNode) => {
    const url =
      node.type === "media"
        ? node.attrs?.url
        : node.attrs?.extensionKey === "inline-external-image"
          ? (node.attrs.parameters as { src?: unknown } | undefined)?.src
          : undefined;
    if (typeof url === "string") {
      const source = imageSource(url, options);
      if (source) found[url] = source;
    }
    node.content?.forEach(visit);
  };
  visit(adf);
  return found;
}
