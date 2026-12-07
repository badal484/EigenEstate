# App audit report

Made by `pnpm audit:app` on 2026-12-06 18:55 UTC.
14 passes (role × screen size × theme), 836 screen visits.
Screenshots: [docs/qa/index.html](index.html). Each problem is counted once, however many passes saw it.

## Totals

| Kind | Problems |
| --- | ---: |
| Crashes and error screens | 0 |
| Failed requests | 0 |
| Error messages on screen | 0 |
| Permission problems | 0 |
| Raw keys or broken text | 0 |
| Stuck loading | 0 |
| Buttons that do nothing | 0 |
| Layout (sideways scroll, overflow, cut-off text) | 0 |
| Touch targets under 40px (phone) | 3 |
| Emoji used as icons | 2 |
| Accessibility (serious and critical) | 0 |
| Console errors and warnings | 0 |
| Empty screens although demo data should exist | 1 |

## By module

| Module | crash | failed-request | error-state | permission | raw-text | stuck-loading | dead-button | layout | touch-target | emoji-icon | accessibility | console | empty-list |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| advisor | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 3 | 2 | 0 | 0 | 0 |
| campaigns | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |

## Problems

### Touch targets under 40px (phone) (3)

- `/advisor/sessions/:id`: 33×22 button "Good answer" _(OWNER phone dark, OWNER phone light)_
- `/advisor/sessions/:id`: 33×22 button "Wrong or poor answer" _(OWNER phone dark, OWNER phone light)_
- `/advisor/sessions/:id`: 87×16 button "Turn into a FAQ" _(OWNER phone dark, OWNER phone light)_

### Emoji used as icons (2)

- `/advisor/sessions/:id`: button "Good answer" _(ADMIN desktop light, MANAGER desktop light, OWNER desktop dark +5)_
- `/advisor/sessions/:id`: button "Wrong or poor answer" _(ADMIN desktop light, MANAGER desktop light, OWNER desktop dark +5)_

### Empty screens although demo data should exist (1)

- `/campaigns/:id/edit`: no record of this kind to open (nothing links to one) _(OWNER desktop dark, OWNER desktop light, OWNER phone dark +3)_
