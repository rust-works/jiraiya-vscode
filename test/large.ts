// Large pages, made up: what is slow or wrong only shows on these.

/** Text that is not the same twice, so that a diff has something to tell apart. */
const words = "page team release guide server window status network budget review draft library meeting deadline".split(" ");
const sentence = (n: number) =>
  `Item ${n} says the ${words[n % 14]} needs a **${words[(n * 5) % 14]}** before the ${words[(n * 11) % 14]} in week ${n % 52}, and [a link](https://example.com/${n}) with \`code_${n}\`.`;

const many = (count: number, make: (n: number) => string, between = "\n\n") =>
  Array.from({ length: count }, (_, n) => make(n)).join(between);

const table = (rows: number, from = 0) =>
  "| Name | Status | Owner | Notes |\n|------|--------|-------|-------|\n" +
  many(rows, (n) => `| Row ${from + n} | :status[Done]{color=green} | ${words[n % 14]} | ${sentence(from + n)} |`, "\n");

const code = (n: number, lines: number) =>
  "```typescript\n" + many(lines, (i) => `export const value${n}_${i} = compute("${words[i % 14]}", ${i}); // note ${i}`, "\n") + "\n```";

/** A section as pages have them: a heading, text, a list, a table, code and a panel. */
const section = (n: number) =>
  [
    `## Section ${n}`,
    sentence(n * 10),
    `${sentence(n * 10 + 1)} ${sentence(n * 10 + 2)}`,
    many(5, (i) => `- ${sentence(n * 10 + i)}`, "\n"),
    table(4, n * 10),
    code(n, 8),
    `:::panel{type=info}\n${sentence(n * 10 + 3)}\n:::`,
  ].join("\n\n");

const HEADER = "---\ntype: confluence\ninstance: https://example.atlassian.net\npage_id: '4243'\ntitle: Large\nversion: 3\n---\n\n";
const page = (body: string, id = "4243") => `${HEADER.replace("4243", id)}# Large page\n\nFirst words here.\n\n${body}\n\nLast words here.\n`;

export const LARGE: Record<string, string> = {
  mixed100k: page(many(45, section)),
  mixed500k: page(many(225, section)),
  mixed1m: page(many(450, section)),
  table1000: page(table(1000)),
  list2000: page(many(2000, (n) => `- ${sentence(n)}`, "\n")),
  code5000: page(code(1, 5000)),
  paragraphs3000: page(many(3000, sentence)),
  comments500: page(many(3000, sentence), "4244"),
};

/** What the comments on `comments500` are about. */
export const QUOTES = Array.from({ length: 500 }, (_, n) => `Item ${n * 6} says`);
