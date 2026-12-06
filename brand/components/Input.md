# Input

Labelled text field with helper and error text.

- Height `control-md`, radius `radius-md`, fill `surface-100`, border `border-control`, text `body` in `ink`, helper `caption` in `ink-muted`.
- Always a visible label above (never placeholder-only). Placeholders show an example, not instructions.
- Focus: 2px `focus-ring` outline. Error: `danger` border plus a `danger` helper that says how to fix it.
- Money inputs show the Indian format and the spoken form ("80 lakh"); phone inputs accept any spacing and store +91 format.
- Fields accept every supported script; never block non-Latin input.
