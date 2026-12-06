# DataTable

The workhorse of the app: contacts, deals, payments, messages, documents.

- Container: `surface-100`, `border` hairline, `radius-lg`. Header row `surface-200` with `overline` labels in `ink-muted`, 36px tall. Rows `row-height` 44px, `border` between rows, hover `surface-300`, selected `surface-200` with a 2px `brand-marigold` marker on the left edge of the row checkbox column only.
- Text `body`; secondary line `caption` in `ink-muted`. Money and reference numbers in `data` (JetBrains Mono, tabular figures), right-aligned.
- Status in a Badge, never coloured text alone. Phone numbers partly hidden unless the user may see them.
- Toolbar above: search, filters as pills, saved views, bulk actions; empty state with one action. Sticky header on scroll; pagination or infinite scroll with a visible count.
