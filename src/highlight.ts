// Which parts of a code block are keywords, strings and so on. highlight.js
// does the work, with its common languages. The extension and the editor's page
// each bundle it, so nothing is loaded from anywhere.
import hljs from "highlight.js/lib/common";

export interface Token {
  /** Offsets in UTF-16 code units, as `String.slice` counts. */
  from: number;
  to: number;
  /** highlight.js's classes, such as `hljs-keyword`. */
  cls: string;
}

/** Longer code is left plain, as highlighting it would slow typing. */
const MAX_LENGTH = 50_000;

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'" };

/**
 * The tokens of `code`, in order and without overlap. There are none when the
 * language is not named or not known: it is not guessed.
 */
export function tokens(code: string, language: string): Token[] {
  if (!language || code.length > MAX_LENGTH || !hljs.getLanguage(language)) return [];
  const html = hljs.highlight(code, { language, ignoreIllegals: true }).value;
  const found: Token[] = [];
  const open: string[] = [];
  let at = 0;
  // The HTML holds only spans, the five entities above, and text.
  for (const [part] of html.matchAll(/<span class="[^"]*">|<\/span>|&[#\w]+;|[^<&]+/g)) {
    if (part === "</span>") open.pop();
    else if (part.startsWith("<")) open.push(part.slice(13, -2));
    else {
      const length = part.startsWith("&") ? (ENTITIES[part]?.length ?? part.length) : part.length;
      const cls = open[open.length - 1];
      const last = found[found.length - 1];
      // An entity is a part of its own, though the token goes on through it.
      if (cls && last?.cls === cls && last.to === at) last.to += length;
      else if (cls) found.push({ from: at, to: at + length, cls });
      at += length;
    }
  }
  // Offsets that do not add up to the code would colour the wrong letters.
  return at === code.length ? found : [];
}
