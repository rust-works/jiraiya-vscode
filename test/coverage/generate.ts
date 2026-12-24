// Writes test/fixtures/coverage.json, which the unit tests read:
//
//   npm run coverage:generate -- <jiraiya checkout> [<jiraiya program>]
//
// It takes the content model from jiraiya's schema tables and the examples from
// its JFM specification, and converts each document to JFM and back, as it is
// when a page is read, previewed and written.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { AdfNode } from "../../src/render";
import { Case, markCases, pairs, Schema } from "./build";
import { variants } from "./variants";

const [checkout, program = join(checkout ?? "", "target/debug/jiraiya")] = process.argv.slice(2);
if (!checkout) throw new Error("usage: generate <jiraiya checkout> [<jiraiya program>]");
const read = (path: string) => readFileSync(join(checkout, path), "utf8");

// ---- The schema ----

const strings = (rust: string) => [...rust.matchAll(/"([^"]*)"/g)].map((m) => m[1]);

/** The Rust source without comments, and the lists of strings it names. */
function rust(path: string): { source: string; list: (value: string) => string[] } {
  const source = read(path).replace(/^\s*\/\/.*$/gm, "");
  const lists = new Map(
    [...source.matchAll(/const (\w+): &\[&str\] =\s*&\[([^\]]*)\]/g)].map((m) => [m[1], strings(m[2])]),
  );
  return {
    source,
    list: (value) => {
      if (value.startsWith("&[")) return strings(value);
      const found = lists.get(value);
      if (!found) throw new Error(`no list ${value} in ${path}`);
      return found;
    },
  };
}

/** The text of the table `name`, up to the end of its statement. */
function table(source: string, name: string): string {
  const start = source.indexOf(`const ${name}:`);
  if (start < 0) throw new Error(`no table ${name}`);
  return source.slice(start, source.indexOf("\n];", start));
}

const LIST = String.raw`(&\[[^\]]*\]|[A-Z][A-Z_0-9]+)`;

function readSchema(): Schema {
  const nodes = rust("src/atlassian/adf_schema.rs");
  const children: Schema["children"] = {};
  for (const name of ["CONTENT_ENTRIES", "STAGE0_ENTRIES"]) {
    for (const entry of table(nodes.source, name).split(/\(\s*(?="\w+",\s*&\[\s*ContentTerm)/).slice(1)) {
      const atoms = [...entry.matchAll(new RegExp(`atoms: ${LIST}`, "g"))].flatMap((m) => nodes.list(m[1]));
      children[strings(entry)[0]] = [...new Set(atoms)].sort();
    }
  }

  const marks = rust("src/atlassian/adf_mark_schema.rs");
  const map = (name: string) =>
    Object.fromEntries(
      [...table(marks.source, name).matchAll(new RegExp(String.raw`\(\s*"(\w+)",\s*${LIST},?\s*\)`, "g"))].map((m) => [
        m[1],
        marks.list(m[2]),
      ]),
    );
  const refused = [
    ...table(marks.source, "BLOCK_MARKS_REFUSED_UNDER").matchAll(
      new RegExp(String.raw`\(\s*"(\w+)",\s*${LIST},\s*${LIST},?\s*\)`, "g"),
    ),
  ].map((m): Schema["refused"][number] => [m[1], marks.list(m[2]), marks.list(m[3])]);

  // jiraiya does not check the marks of every node. Atlassian's schema has them.
  const { definitions } = JSON.parse(read("assets/adf-schema/full.json"));
  const blockMarks = map("BLOCK_MARKS_ENTRIES");
  const inlineMarks = map("INLINE_NODE_MARKS_ENTRIES");
  const known = new Set(Object.values(children).flat());
  for (const type of [...known].filter((t) => t !== "text" && !(t in blockMarks) && !(t in inlineMarks)).sort()) {
    const found = Object.entries(definitions as Record<string, any>)
      .filter(([name]) => name.startsWith(`${type}_`))
      .flatMap(([, definition]) => JSON.stringify(definition).match(/\w+(?=_mark"\})/g) ?? []);
    if (found.length > 0) blockMarks[type] = [...new Set(found)].sort();
  }
  return {
    version: /SCHEMA_VERSION: &str = "([^"]+)"/.exec(nodes.source)![1],
    children,
    textMarks: map("INLINE_MARKS_ENTRIES"),
    inlineMarks,
    blockMarks,
    refused,
  };
}

// ---- The converter ----

function convert(args: string[], input: string): { ok: boolean; out: string; err: string } {
  const run = spawnSync(resolve(program), ["convert", ...args], {
    input,
    encoding: "utf8",
    env: { ...process.env, JIRAIYA_LOG_DISABLE: "1" },
  });
  if (run.error) throw run.error;
  return { ok: run.status === 0, out: run.stdout, err: run.stderr.trim() };
}

/** JSON with its keys in order. */
const sorted = (value: unknown) =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v,
  );

/** Leaves out what the converter may write in another way: empty values, and the order of marks. */
function normal(node: AdfNode): unknown {
  const attrs = Object.entries(node.attrs ?? {}).filter(
    ([key, value]) => value !== undefined && !(key === "localId" && !value),
  );
  return {
    type: node.type,
    text: node.text,
    attrs: Object.fromEntries(attrs),
    marks: [...(node.marks ?? [])].map((m) => sorted([m.type, m.attrs ?? {}])).sort(),
    content: (node.content ?? []).map(normal),
  };
}

const problems: string[] = [];

/** The document as it is after a trip through JFM. */
function roundTrip({ name, adf }: Case): { name: string; adf: AdfNode } {
  const jfm = convert(["from-adf"], JSON.stringify(adf));
  if (!jfm.ok) {
    problems.push(`${name}: from-adf: ${jfm.err}`);
    return { name, adf };
  }
  const checked = convert(["to-adf", "--compact"], jfm.out);
  const back = checked.ok ? checked : convert(["to-adf", "--compact", "--no-validate"], jfm.out);
  if (!checked.ok) problems.push(`${name}: to-adf: ${checked.err}\n${jfm.out}`);
  if (!back.ok) return { name, adf };
  const after = JSON.parse(back.out) as AdfNode;
  if (!isDeepStrictEqual(normal(adf), normal(after))) {
    problems.push(`${name}: changed by the round trip\n${JSON.stringify(adf)}\n${jfm.out}${back.out}`);
  }
  if (back.err) problems.push(`${name}: warns: ${back.err}\n${jfm.out}`);
  return { name, adf: after };
}

/** Each fenced block of JFM in the specification, and what it converts to. */
function examples(): { name: string; jfm: string; adf: AdfNode }[] {
  const lines = read("docs/specs/jfm.md").split("\n");
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^( *)(`{3,}|~{3,})(.*)$/.exec(lines[i]);
    if (!open) continue;
    const [start, body] = [i + 1, [] as string[]];
    while (lines[++i].trim() !== open[2]) body.push(lines[i].slice(open[1].length));
    if (!/^markdown\b/.test(open[3])) continue;
    const jfm = body.join("\n") + "\n";
    const name = `jfm.md:${start}`;
    const run = convert(["to-adf", "--compact", "--no-validate"], jfm);
    const checked = convert(["to-adf"], jfm);
    if (!checked.ok) problems.push(`${name}: ${checked.err}\n${jfm}`);
    else if (checked.err) problems.push(`${name}: warns: ${checked.err}\n${jfm}`);
    if (run.ok) found.push({ name, jfm, adf: JSON.parse(run.out) as AdfNode });
  }
  return found;
}

// ---- The fixture ----

const schema = readSchema();
const groups = {
  pairs: pairs(schema).map(roundTrip),
  marks: markCases(schema).map(roundTrip),
  variants: variants().map(roundTrip),
  examples: examples(),
};
const list = (items: unknown[]) => `[\n${items.map((i) => JSON.stringify(i)).join(",\n")}\n]`;
writeFileSync(
  resolve(__dirname, "../../../test/fixtures/coverage.json"),
  `{\n"schema": ${JSON.stringify(schema)},\n` +
    `${Object.entries(groups).map(([name, items]) => `${JSON.stringify(name)}: ${list(items)}`).join(",\n")}\n}\n`,
);
console.log(Object.entries(groups).map(([name, items]) => `${items.length} ${name}`).join(", "));
if (problems.length > 0) console.log(`\n${problems.length} to look at:\n\n${problems.join("\n\n")}`);
