// JavaScript reads `100.0` as `100`, and `convert splice` tells them apart, so
// sending ADF back through JSON.stringify would rewrite source that was not
// touched. This writes what is unchanged with its numbers spelled as before.

/** A string, which is left alone, or a number with a fraction or exponent. */
const TOKEN = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+(?:[eE][+-]?\d+)?|[eE][+-]?\d+)/g;
/** A number held as a string, as JSON.stringify writes it. */
const HELD = /"\\u0001(-?[\d.eE+-]+)"/g;

/**
 * `value` as JSON. Every object or array in it that also stands in `original`,
 * which is JSON text, is written as it was there.
 */
export function stringifyLike(value: unknown, original: string): string {
  const held: unknown = JSON.parse(original.replace(TOKEN, (t) => (t[0] === '"' ? t : `"\\u0001${t}"`)));
  const spelled = new Map<string, unknown>();
  const visit = (node: unknown) => {
    if (typeof node !== "object" || node === null) return;
    const text = JSON.stringify(node);
    if (!text.includes("\\u0001")) return;
    spelled.set(JSON.stringify(JSON.parse(text.replace(HELD, "$1"))), node);
    Object.values(node).forEach(visit);
  };
  visit(held);
  if (spelled.size === 0) return JSON.stringify(value);
  return JSON.stringify(value, (_, v) =>
    typeof v === "object" && v !== null ? (spelled.get(JSON.stringify(v)) ?? v) : v,
  ).replace(HELD, "$1");
}
