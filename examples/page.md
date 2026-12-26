---
type: confluence
instance: https://example.atlassian.net
title: JFM example
---

:::panel{type=info}
Status is :status[In Progress]{color=blue}, due :date[2026-12-31], owned by
:mention[Alice]{id=abc123}. :tada:
:::

::extension{type=com.atlassian.confluence.macro.core key=toc params='{"macroParams":{"maxLevel":{"value":"2"}}}'}

# Release notes

Text can be **bold**, *italic*, ~~struck~~, [underlined]{underline}, `code`,
:span[coloured]{color=#c9372c}, :span[highlighted]{bg=#fedec8} or H:span[2]{sub}O.
A bare address is a card: https://example.com/page.

![How the preview is made](./pipeline.svg){width=80}
:::caption
Nothing leaves your computer.
:::

![A remote test image](https://upload.wikimedia.org/wikipedia/commons/4/47/PNG_transparency_demonstration_1.png){width=40}

## Panels

:::panel{type=note}
A note.
:::

:::panel{type=success}
A success.
:::

:::panel{type=warning}
A warning.
:::

:::panel{type=error}
An error.
:::

:::panel{type=custom icon=":rocket:" color=#eae6ff}
Your own icon and colour.
:::

## Layout

::::layout
:::column{width=66.66}
**Wide column**

1. First
2. Second
   - Nested
:::
:::column{width=33.34}
**Narrow column**

- [x] Done
- [ ] To do for :mention[Bob]{id=def456}
:::
::::

:::expand{title="Details"}
> A quote, inside an expand.
:::

:::decisions
- <> Use PostgreSQL {localId=d-1}
- <> Which queue? {localId=d-2 state=UNDECIDED}
:::

## Tables and code

| Check     | Result                         |
|-----------|:------------------------------:|
| Unit      | :status[Passed]{color=green}   |
| On screen | :status[Pending]{color=yellow} |

::::table{numbered}
:::tr
:::th
Merged cells
:::
:::th{colspan=2}
Two columns
:::
:::
:::tr
:::td{rowspan=2 bg=#e3fcef}
Two rows
:::
:::td
A
:::
:::td
B
:::
:::
:::tr
:::td
C
:::
:::td{bg=#fffae6}
D
:::
:::
::::

```rust
fn main() {
    println!("1 < 2");
}
```

## Links and files

::card[https://github.com/rust-works/jiraiya]

An attachment is on the site, so the preview shows only its name.

![Architecture](attachment:architecture.png)

Other macros are labelled boxes.

::extension{type=com.atlassian.confluence.macro.core key=children params='{"macroParams":{"depth":{"value":"2"}}}'}

## Try these

The block below raises a warning, because a panel does not read `bogus`.

:::panel{type=note bogus=1}
Text.
:::

To see an error, paste this outside the code fence. An `expand` cannot be
inside a `panel`, but the preview still shows it.

```markdown
:::panel{type=info}
:::expand{title=No}
Text.
:::
:::
```

For an error that stops the conversion, write `:date[soon]` outside the
backticks. The preview keeps the last good page and shows the message above it.
