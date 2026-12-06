# Button

Pill-shaped buttons; one ink primary per view.

- **Primary** (`primary` fill, `on-primary` text): the main action of the screen. Only one.
- **Secondary** (`surface-100` fill, `border-control` border, `ink` text): every other action.
- **Brand** (`brand-marigold` fill, `on-marigold` text): website calls-to-action and "Talk to the advisor" only; never next to a primary.
- **Ghost**: low-emphasis actions in toolbars and dialogs (hover `surface-300`).
- **Danger** (`danger` text and border): destructive or stopping actions; always confirm.
- Sizes: `control-sm` 32px (tables, toolbars), `control-md` 40px (default), `control-lg` 48px (website, mobile). Radius `radius-pill`; label `body-strong`; icon 16px with `space-2` gap.
- Labels are verbs ("Book site visit", "Approve and launch"), translated, never truncated: buttons grow with Hindi and other scripts.
- Disabled buttons show why in a tooltip or helper text. Loading shows a spinner inside and keeps the width.
