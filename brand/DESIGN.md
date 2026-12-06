# Eigen Estate

The design system for Eigen Estate: an AI property advisor for Indian real estate that talks to buyers on calls, WhatsApp and chat in their own language, with the CRM, campaigns and documents behind it. Calm, confident and Indian-first: black ink like the logo, warm off-white paper, and one marigold accent.

## The idea in one line

**Monochrome confidence, one warm accent, real product on show.** Ink on paper does almost all the work; marigold appears once per view to point at what matters; the product itself (screens, conversations, numbers) is the imagery.

## Two modes, one brand

|         | Website (apps/site)                                                                                | App (apps/web)                                                                                 |
| ------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Feel    | Spacious, editorial, expressive                                                                    | Compact, fast, calm (like a good work tool)                                                    |
| Type    | `display-xl`, `display-l`, `body-l`                                                                | `heading-1` to `heading-3`, `body`, `caption`, `overline`                                      |
| Spacing | `space-12` to `space-24` between sections                                                          | `space-4` to `space-8`; `row-height` 44px rows                                                 |
| Colour  | Hero glow: `brand-peach` → `brand-sand` → `surface-0` behind the headline; otherwise ink and paper | Ink and paper; `brand-marigold` only for the active nav item, focus and the first chart series |
| Imagery | Real product screenshots in `radius-xl` frames with `shadow-2`                                     | No decoration; data is the picture                                                             |

Never bring website spacing into the app: agents spend all day in tables, the inbox and the review screen, and density helps them.

## Voice and words

- Plain and short. Say what happens: "Reminder sent to Priya on WhatsApp", not "Notification dispatched successfully".
- Confident, never hype: no "revolutionary", no "10x", no invented numbers.
- Human about money and law: "Due on 12 Jan 2027 · ₹2,50,000", never vague. Legal screens always say "This is not legal advice".
- Bilingual by default: every string exists in English and Hindi and is ready for all 11 languages. Write sentences that survive translation: no idioms, no text inside images.
- Indian formats everywhere: ₹12,50,000, "₹1.25 crore", dates day-first (12 Jan 2027), times in India time.
- Honest marketing: no fake testimonials, logos, ratings or user counts. Empty slots stay empty until real, permitted ones exist.

## Logo

The mark is a swept **E** built from three bars; the lockup adds a hairline divider and the wordmark (**Eigen** bold, Estate light). Files in Assets → Logos.

- Black (`ink` light value, #0b0b0c) on light grounds; white (#f4f4f2) on dark grounds. Never in marigold, peach or any other colour, never on a busy photo, never stretched, outlined, rotated or with effects.
- Clear space on every side: the height of one bar of the E.
- Minimum size: lockup 120px wide on screen; mark alone 20px tall (favicon, app sidebar collapsed, WhatsApp profile).
- App sidebar: lockup at 28px tall; collapsed sidebar and favicon: mark only.

## Colour

Built on two neutrals and one accent. Every pairing below meets WCAG AA in both themes.

- Text: `ink` on `surface-0`, `surface-100` or `surface-200`; secondary text `ink-muted`. Nothing lighter for text.
- Surfaces: page `surface-0`; cards, tables and inputs `surface-100` with a `border` hairline; quiet fills `surface-200`; hover `surface-300`.
- Primary action: `primary` fill with `on-primary` text (an ink pill, like the logo). One primary button per view.
- Accent: `brand-marigold` for the active navigation marker, link hover, focus (`focus-ring`) and the first chart series; `brand-marigold-soft` behind AI advisor bubbles and brand badges. One marigold thing per view.
- Status: `success`, `warning`, `danger`, `info`, each with its `-soft` background for badges and banners. Status never relies on colour alone: always a word or icon too.
- Website warmth: `brand-peach` and `brand-sand` only for the hero glow, the cover and illustrations; text on peach uses `on-peach`.
- Avoid: blue-purple gradients, neon, coloured cards with left borders, more than one accent.

## Typography

- **Outfit** (display) for headlines: geometric like the wordmark. **Inter** (sans) for all UI and reading text. **JetBrains Mono** (mono) for reference numbers and aligned money columns. **Noto Sans Devanagari / Noto Sans** cover Hindi and the other Indian scripts in every stack.
- Load from Google Fonts: `https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700&family=Inter:wght@400;500;600;700&family=Noto+Sans+Devanagari:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap` (add Noto Sans Tamil, Telugu, Kannada, Malayalam, Bengali, Gujarati, Gurmukhi and Oriya subsets as each language goes live).
- Scale: `display-xl` 64, `display-l` 48, `heading-1` 32, `heading-2` 24, `heading-3` 18, `body-l` 16, `body` 14, `caption` 12, `overline` 12, `data` 13.
- Indian scripts need room: add about 15% line height for Devanagari and other Indic text, never use letter spacing or capitals on them, and never let a translated label truncate without a tooltip.
- Numbers in tables use tabular figures (`font-variant-numeric: tabular-nums`) and align right.

## Layout and spacing

- 4px grid: `space-1` 4 … `space-24` 96.
- App: sidebar `sidebar-width` 240px (64px collapsed), page padding `space-6`, sections `space-8` apart, cards padded `space-4` (dense) or `space-6` (spacious), rows `row-height` 44px, controls `control-md` 40px (`control-sm` 32px in toolbars and tables).
- Website: content up to `content-max` 1200px, sections padded `space-24` (desktop) / `space-16` (mobile), 12-column grid, buttons `control-lg` 48px.
- Radius: buttons, badges and chips `radius-pill`; inputs and menus `radius-md`; cards, dialogs and chat bubbles `radius-lg`; website screenshot frames `radius-xl`.
- Elevation: prefer a `border` hairline; `shadow-1` for resting cards only where borders feel heavy; `shadow-2` for menus, popovers, dialogs and the chat widget.

## Components

See the Components section: Button, Input, Badge, Card, DataTable. Rules shared by all:

- Focus: 2px `focus-ring` outline, 2px offset, on everything focusable.
- Disabled: 40% opacity and no pointer; never the only way to explain why (add a hint).
- Loading: skeleton blocks in `surface-200`, not spinners, for page loads; a spinner inside the button for actions.
- Empty states: one line of `ink-muted` text, one action, no illustrations of people.

## Iconography and imagery

- Icons: Lucide, 1.5px stroke, 16px in tables and buttons, 20px in navigation; colour `ink` or `ink-muted`; never filled multi-colour icons, never emoji as icons.
- Imagery: real product screenshots made from fake demo data, in `radius-xl` frames. No stock photos of people, no faces, no AI-generated people, no mascots.
- Charts: `chart-1` marigold first, then `chart-2` ink, `chart-3` teal, `chart-4` grey; hairline gridlines in `border`; labels in `caption`; always a number label for the key value.

## Motion

Quick and quiet: 120–200ms ease-out for hovers, menus and toasts; no bouncing, no parallax, nothing that loops except loading skeletons. Respect `prefers-reduced-motion`.

## Accessibility

AA contrast in both themes (body text 4.5:1, large text, control borders, icons and focus 3:1); keyboard access to every action; visible focus; labels on every input; status by text as well as colour; touch targets at least 40px (48px on the website and mobile); screen-reader text for icon-only buttons.

## Using it in code

- Expose every token as a CSS custom property with the same name (`--ink`, `--surface-100`, `--brand-marigold`, `--space-4`, `--radius-pill` …), light values on `:root` and dark values on `[data-theme="dark"]`.
- Map Tailwind's theme to those variables (colours, spacing, radius, font families, shadows), so classes read `bg-surface-100 text-ink rounded-pill`. Never hard-code a hex value or a pixel size that has a token.
- Share one `@eigen/ui` package between apps/web and apps/site so the website and the app are visibly one product.
