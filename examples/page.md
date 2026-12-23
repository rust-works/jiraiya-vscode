---
type: confluence
instance: https://example.atlassian.net
title: JFM example
---

# Release notes

:::panel{type=info}
Status is :status[In Progress]{color=blue}, due :date[2026-12-31]. :tada:
:::

:::expand{title="Details"}
::card[https://example.com/page]

- [ ] A task for :mention[Alice]{id=abc123}
:::

:::decisions
- <> Use PostgreSQL {localId=d-1}
:::

## Try these

The block below raises a warning, because a panel does not read `bogus`.

:::panel{type=note bogus=1}
Text.
:::

To see an error, paste this outside the code fence. An `expand` cannot be
inside a `panel`.

```markdown
:::panel{type=info}
:::expand{title=No}
Text.
:::
:::
```
