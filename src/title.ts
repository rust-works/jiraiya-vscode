import { frontmatter, isJfm, splitLines } from "./diagnostics";

/**
 * The title that the frontmatter gives a page or an issue. This reads only the
 * simple values jiraiya writes; it is not a YAML parser.
 */
export function pageTitle(text: string): { title?: string; subtitle?: string } {
  if (!isJfm(text)) return {};
  const lines = splitLines(text);
  const { open, close } = frontmatter(lines)!;
  const values = lines.slice(open + 1, close);

  const read = (key: string): string | undefined => {
    const at = values.findIndex((l) => l.startsWith(`${key}:`));
    if (at < 0) return undefined;
    let value = values[at].slice(key.length + 1).trim();
    if (value === "" || /^[|>][+-]?$/.test(value)) {
      const next = values.slice(at + 1);
      const end = next.findIndex((l) => !/^\s+\S/.test(l));
      value = next.slice(0, end < 0 ? next.length : end).map((l) => l.trim()).join(" ");
      return value || undefined;
    }
    const double = /^"(?:[^"\\]|\\.)*"/.exec(value);
    if (double) {
      try {
        return JSON.parse(double[0]) as string;
      } catch {
        return double[0].slice(1, -1); // An escape that only YAML has.
      }
    }
    const single = /^'((?:[^']|'')*)'/.exec(value);
    if (single) return single[1].replaceAll("''", "'");
    return value.replace(/(^|\s)#.*$/, "").trim() || undefined;
  };

  return { title: read("title") ?? read("summary"), subtitle: read("key") };
}
