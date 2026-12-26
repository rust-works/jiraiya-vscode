---
type: confluence
instance: https://example.atlassian.net
title: Syntax highlighting demo
---

## Rust

```rust
/// Greets everyone on the list.
fn greet(names: &[&str]) -> usize {
    for name in names {
        println!("Hello, {name}!"); // one line each
    }
    names.len()
}
```

## TypeScript

```typescript
interface Page {
  id: number;
  title: string;
}

const titles = (pages: Page[]): string[] => pages.filter((p) => p.id > 0).map((p) => p.title);
```

## Python

```python
def fib(n: int) -> int:
    """The n-th Fibonacci number."""
    return n if n < 2 else fib(n - 1) + fib(n - 2)
```

## Shell

```bash
for file in *.md; do
  echo "Checking $file"  # convert, and throw the result away
  jiraiya convert to-adf "$file" > /dev/null
done
```

## JSON

```json
{ "status": "done", "count": 3, "tags": ["a", "b"], "archived": false }
```

## No language

```
let this = "stays plain"; // nothing names a language
```

## Try it

Type in this empty Rust block and watch the colours appear.

```rust
// your code here
```
