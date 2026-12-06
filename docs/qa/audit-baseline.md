# App audit report (baseline, before fixes)

Made by `pnpm audit:app` on 2026-12-06 14:58 UTC.
12 passes (role × screen size × theme), 810 screen visits.
Screenshots: [docs/qa/index.html](index.html). Each problem is counted once, however many passes saw it.

## Totals

| Kind                                             | Problems |
| ------------------------------------------------ | -------: |
| Crashes and error screens                        |        0 |
| Failed requests                                  |        6 |
| Error messages on screen                         |        0 |
| Permission problems                              |        1 |
| Raw keys or broken text                          |        9 |
| Stuck loading                                    |        3 |
| Buttons that do nothing                          |       28 |
| Layout (sideways scroll, overflow, cut-off text) |      295 |
| Touch targets under 40px (phone)                 |      519 |
| Emoji used as icons                              |      220 |
| Accessibility (serious and critical)             |        9 |
| Console errors and warnings                      |        7 |
| Empty screens although demo data should exist    |        4 |

## By module

| Module         | crash | failed-request | error-state | permission | raw-text | stuck-loading | dead-button | layout | touch-target | emoji-icon | accessibility | console | empty-list |
| -------------- | ----: | -------------: | ----------: | ---------: | -------: | ------------: | ----------: | -----: | -----------: | ---------: | ------------: | ------: | ---------: |
| account        |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      9 |           16 |          6 |             0 |       0 |          0 |
| advisor        |     0 |              0 |           0 |          0 |        0 |             0 |           1 |     17 |           18 |          9 |             1 |       0 |          1 |
| billing        |     0 |              0 |           0 |          0 |        0 |             0 |           0 |     21 |           35 |         20 |             0 |       0 |          1 |
| bookings       |     0 |              1 |           0 |          0 |        0 |             1 |           0 |      6 |            7 |          5 |             0 |       1 |          0 |
| campaigns      |     0 |              0 |           0 |          0 |        0 |             0 |           2 |     12 |           20 |         11 |             0 |       0 |          1 |
| contacts       |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      6 |           20 |          7 |             1 |       0 |          0 |
| data           |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      3 |            5 |          5 |             1 |       0 |          0 |
| deadlines      |     0 |              0 |           0 |          0 |        0 |             0 |           4 |      3 |           10 |          3 |             1 |       0 |          0 |
| deals          |     0 |              1 |           0 |          0 |        0 |             0 |           2 |     21 |           26 |          7 |             0 |       1 |          0 |
| dev            |     0 |              0 |           0 |          0 |        3 |             0 |           5 |     24 |           53 |          9 |             0 |       0 |          1 |
| documents      |     0 |              1 |           0 |          0 |        0 |             0 |           2 |      6 |           21 |          5 |             0 |       1 |          0 |
| enquiries      |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      3 |            9 |          2 |             0 |       0 |          0 |
| home           |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      3 |            8 |          2 |             0 |       0 |          0 |
| inbox          |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      3 |            5 |          3 |             0 |       0 |          0 |
| journeys       |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      9 |           15 |          8 |             0 |       0 |          0 |
| listings       |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      3 |            6 |          5 |             0 |       0 |          0 |
| messages       |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      6 |           10 |          5 |             0 |       0 |          0 |
| notifications  |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      5 |            5 |          5 |             0 |       0 |          0 |
| onboarding     |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      3 |            8 |          2 |             0 |       0 |          0 |
| partner-portal |     0 |              1 |           0 |          0 |        0 |             1 |           0 |      6 |            5 |          5 |             0 |       1 |          0 |
| partners       |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      3 |            6 |          5 |             1 |       0 |          0 |
| platform       |     0 |              1 |           0 |          1 |        0 |             0 |           3 |      9 |            0 |          0 |             0 |       1 |          0 |
| projects       |     0 |              0 |           0 |          0 |        0 |             0 |           1 |      6 |           18 |          7 |             0 |       0 |          0 |
| reports        |     0 |              0 |           0 |          0 |        0 |             0 |           1 |      3 |           13 |          2 |             0 |       0 |          0 |
| search         |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      3 |            5 |          5 |             0 |       0 |          0 |
| service        |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      6 |           17 |          5 |             0 |       0 |          0 |
| settings       |     0 |              1 |           0 |          0 |        6 |             1 |           4 |     45 |           94 |         39 |             3 |       2 |          0 |
| support        |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      9 |           15 |          8 |             0 |       0 |          0 |
| tasks          |     0 |              0 |           0 |          0 |        0 |             0 |           1 |      3 |            9 |          5 |             0 |       0 |          0 |
| team           |     0 |              0 |           0 |          0 |        0 |             0 |           0 |     21 |            5 |          2 |             0 |       0 |          0 |
| units          |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      3 |            5 |          2 |             0 |       0 |          0 |
| visits         |     0 |              0 |           0 |          0 |        0 |             0 |           0 |      3 |            8 |          5 |             0 |       0 |          0 |
| voice          |     0 |              0 |           0 |          0 |        0 |             0 |           2 |     12 |           22 |         11 |             1 |       0 |          0 |

## Problems

### Failed requests (6)

- `/bookings`: GET /api/v1/crm/bookings → 500 INTERNAL _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/deals/:id`: GET /api/v1/crm/bookings/d48fdb3b-5f06-4e75-b0c3-6a599f827492 → 500 INTERNAL _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/documents/:id`: GET /api/v1/documents/download → 401 UNAUTHENTICATED _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +2)_
- `/partner-portal`: GET /api/v1/crm/partner-portal → 403 FORBIDDEN _(ADMIN desktop light, MANAGER desktop light, OWNER desktop dark +5)_
- `/platform/companies/:id`: GET /api/v1/platform/companies/0a6b1c3e-0000-4000-8000-00000000e001/support-view → 403 FORBIDDEN _(PLATFORM desktop light)_
- `/settings/service`: GET /api/v1/service/settings → 500 INTERNAL _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_

### Permission problems (1)

- `/platform/translations`: should see this screen but is told no permission _(PLATFORM desktop light)_

### Raw keys or broken text (9)

- `/dev/ui`: button without a name _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +9)_
- `/dev/ui`: [tab All
  2] button without a name _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/dev/ui`: [tab Open
  1] button without a name _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/settings/templates/:id`: "{{" in "Hello {{name}},

Congratulations! Your booking of unit {{uni" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_

- `/settings/templates/:id`: "}}" in "Hello {{name}},

Congratulations! Your booking of unit {{uni" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_

- `/settings/templates/:id`: "{{" in "Dear {{name}}, booking of unit {{unit}} in {{project}} is co" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/settings/templates/:id`: "}}" in "Dear {{name}}, booking of unit {{unit}} in {{project}} is co" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/settings/templates/:id`: "{{" in "Booking confirmed: {{unit}}, {{project}}" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/settings/templates/:id`: "}}" in "Booking confirmed: {{unit}}, {{project}}" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_

### Stuck loading (3)

- `/bookings`: still loading after 5 seconds _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/partner-portal`: still loading after 5 seconds _(ADMIN desktop light, MANAGER desktop light, OWNER desktop dark +5)_
- `/settings/service`: still loading after 5 seconds _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_

### Buttons that do nothing (28)

- `/advisor/playground`: "Search" does nothing _(ADMIN desktop light, MANAGER desktop light, OWNER desktop light)_
- `/campaigns/:id`: "Who can be reached?" does nothing _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +2)_
- `/campaigns/audiences`: "Who can be reached?" does nothing _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +2)_
- `/deadlines`: "Overdue" does nothing _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +3)_
- `/deadlines`: "This week" does nothing _(CHANNEL_PARTNER desktop light)_
- `/deadlines`: "Later" does nothing _(CHANNEL_PARTNER desktop light)_
- `/deadlines`: "Finished" does nothing _(CHANNEL_PARTNER desktop light)_
- `/deals`: "Clear" does nothing _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +3)_
- `/deals`: "Board" does nothing _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +3)_
- `/dev/ui`: "Show toast" does nothing _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/dev/ui`: "Primary" does nothing _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/dev/ui`: "Secondary" does nothing _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/dev/ui`: "Talk to advisor" does nothing _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/dev/ui`: "Ghost" does nothing _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/documents`: "All" does nothing _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +3)_
- `/documents/:id`: "1" does nothing _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +2)_
- `/platform/billing`: "Manage" does nothing _(PLATFORM desktop light)_
- `/platform/billing`: "New version" does nothing _(PLATFORM desktop light)_
- `/platform/help`: "Edit" does nothing _(PLATFORM desktop light)_
- `/projects/:id`: "Towers and units" does nothing _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +3)_
- `/reports`: "Sales" does nothing _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +3)_
- `/settings/advisor`: "Copy code" does nothing _(ADMIN desktop light, OWNER desktop light)_
- `/settings/crm`: "Contact rules" does nothing _(ADMIN desktop light, OWNER desktop light)_
- `/settings/crm`: "Do-not-contact list" does nothing _(MANAGER desktop light)_
- `/settings/voice/numbers`: "Edit" does nothing _(ADMIN desktop light, OWNER desktop light)_
- `/tasks`: "Due today" does nothing _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +3)_
- `/voice/calls`: "Search" does nothing _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +2)_
- `/voice/talk`: "Search" does nothing _(ADMIN desktop light, OWNER desktop light)_

### Layout (sideways scroll, overflow, cut-off text) (295)

- `/`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/account`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/account`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/account`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/account/sessions`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/account/sessions`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/account/sessions`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/account/two-step`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/account/two-step`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/account/two-step`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/advisor`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/advisor`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/advisor`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/advisor/knowledge`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/advisor/knowledge`: cut-off text: span "Actions" _(ADMIN desktop light, MANAGER desktop light, OWNER desktop dark +1)_
- `/advisor/knowledge`: cut-off text: span "Shareable with customers" _(ADMIN desktop light, MANAGER desktop light, OWNER desktop dark +1)_
- `/advisor/knowledge`: page scrolls sideways (587px wide in 390px) _(OWNER phone dark, OWNER phone light)_
- `/advisor/knowledge`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/advisor/knowledge`: cut-off text: span "Actions" _(OWNER phone dark, OWNER phone light)_
- `/advisor/knowledge`: cut-off text: span "Shareable with customers" _(OWNER phone dark, OWNER phone light)_
- `/advisor/knowledge`: page scrolls sideways (835px wide in 820px) _(OWNER tablet dark, OWNER tablet light)_
- `/advisor/knowledge`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/advisor/knowledge`: cut-off text: span "Actions" _(OWNER tablet dark, OWNER tablet light)_
- `/advisor/knowledge`: cut-off text: span "Shareable with customers" _(OWNER tablet dark, OWNER tablet light)_
- `/advisor/playground`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/advisor/playground`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/advisor/playground`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/billing`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/billing`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/billing`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/billing/details`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/billing/details`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/billing/details`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/billing/invoices`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/billing/invoices`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/billing/invoices`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/billing/invoices/:id`: cut-off text: a "Skip to main content" _(OWNER desktop dark, OWNER desktop light)_
- `/billing/invoices/:id`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/billing/invoices/:id`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/billing/plans`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/billing/plans`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/billing/plans`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/billing/usage`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/billing/usage`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/billing/usage`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/billing/wallet`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/billing/wallet`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/billing/wallet`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/bookings`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/bookings`: cut-off text: span "Loading…" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +3)_
- `/bookings`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/bookings`: cut-off text: span "Loading…" _(OWNER phone dark, OWNER phone light)_
- `/bookings`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/bookings`: cut-off text: span "Loading…" _(OWNER tablet dark, OWNER tablet light)_
- `/campaigns`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/campaigns`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/campaigns`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/campaigns/:id`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +3)_
- `/campaigns/:id`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/:id`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/campaigns/audiences`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/campaigns/audiences`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/audiences`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/campaigns/new`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/campaigns/new`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/new`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/contacts`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/contacts`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/contacts`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/contacts/:id`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/contacts/:id`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/contacts/:id`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/data`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/data`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/data`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/deadlines`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/deadlines`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/deals`: page scrolls sideways (1625px wide in 1440px) _(ADMIN desktop light, MANAGER desktop light, OWNER desktop dark +1)_
- `/deals`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/deals`: cut-off text: span "Move Rohan Deshpande · Riverside Greens " _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +2)_
- `/deals`: cut-off text: span "Move प्रिया शर्मा · Riverside Greens (De" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +2)_
- `/deals`: cut-off text: span "Move Imran Shaikh · Riverside Greens (De" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +2)_
- `/deals`: cut-off text: span "Move Lakshmi Iyer · Riverside Greens (De" _(ADMIN desktop light, MANAGER desktop light, OWNER desktop dark +1)_
- `/deals`: page scrolls sideways (1377px wide in 390px) _(OWNER phone dark, OWNER phone light)_
- `/deals`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/deals`: cut-off text: span "Move Rohan Deshpande · Riverside Greens " _(OWNER phone dark, OWNER phone light)_
- `/deals`: cut-off text: span "Move प्रिया शर्मा · Riverside Greens (De" _(OWNER phone dark, OWNER phone light)_
- `/deals`: cut-off text: span "Move Imran Shaikh · Riverside Greens (De" _(OWNER phone dark, OWNER phone light)_
- `/deals`: cut-off text: span "Move Lakshmi Iyer · Riverside Greens (De" _(OWNER phone dark, OWNER phone light)_
- `/deals`: page scrolls sideways (1625px wide in 820px) _(OWNER tablet dark, OWNER tablet light)_
- `/deals`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/deals`: cut-off text: span "Move Rohan Deshpande · Riverside Greens " _(OWNER tablet dark, OWNER tablet light)_
- `/deals`: cut-off text: span "Move प्रिया शर्मा · Riverside Greens (De" _(OWNER tablet dark, OWNER tablet light)_
- `/deals`: cut-off text: span "Move Imran Shaikh · Riverside Greens (De" _(OWNER tablet dark, OWNER tablet light)_
- `/deals`: cut-off text: span "Move Lakshmi Iyer · Riverside Greens (De" _(OWNER tablet dark, OWNER tablet light)_
- `/deals/:id`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +3)_
- `/deals/:id`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/dev/simulator`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/dev/simulator`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/dev/simulator`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/dev/ui`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/dev/ui`: cut-off text: span "Add" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/dev/ui`: cut-off text: span "Settings" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/dev/ui`: [tab All
  2] cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/dev/ui`: [tab All
  2] cut-off text: span "Add" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/dev/ui`: [tab All
  2] cut-off text: span "Settings" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/dev/ui`: [tab Open
  1] cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/dev/ui`: [tab Open
  1] cut-off text: span "Add" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/dev/ui`: [tab Open
  1] cut-off text: span "Settings" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/dev/ui`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: cut-off text: span "Add" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: cut-off text: span "Settings" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: [tab All
  2] cut-off text: a "Skip to main content" _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] cut-off text: span "Add" _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] cut-off text: span "Settings" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] cut-off text: a "Skip to main content" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] cut-off text: span "Add" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] cut-off text: span "Settings" _(OWNER phone light)_
- `/dev/ui`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/dev/ui`: cut-off text: span "Add" _(OWNER tablet dark, OWNER tablet light)_
- `/dev/ui`: cut-off text: span "Settings" _(OWNER tablet dark, OWNER tablet light)_
- `/documents`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/documents`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/documents`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/documents/:id`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +3)_
- `/documents/:id`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/documents/:id`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/enquiries/:id`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/enquiries/:id`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/enquiries/:id`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/inbox`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/inbox`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/inbox`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/journeys`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/journeys`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/journeys`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/journeys/:id`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +3)_
- `/journeys/:id`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/journeys/:id`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/journeys/new`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/journeys/new`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/journeys/new`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/listings`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/listings`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/listings`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/messages`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/messages`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/messages`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/messages/:id`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +3)_
- `/messages/:id`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/messages/:id`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/notifications`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/notifications`: cut-off text: span "Unread:" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +2)_
- `/notifications`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/notifications`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/notifications`: cut-off text: span "Unread:" _(OWNER tablet dark, OWNER tablet light)_
- `/onboarding`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/onboarding`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/onboarding`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/partner-portal`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/partner-portal`: cut-off text: span "Loading…" _(ADMIN desktop light, MANAGER desktop light, OWNER desktop dark +1)_
- `/partner-portal`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/partner-portal`: cut-off text: span "Loading…" _(OWNER phone dark, OWNER phone light)_
- `/partner-portal`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/partner-portal`: cut-off text: span "Loading…" _(OWNER tablet dark, OWNER tablet light)_
- `/partners`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/partners`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/partners`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/platform`: cut-off text: a "Skip to main content" _(PLATFORM desktop light)_
- `/platform/billing`: cut-off text: a "Skip to main content" _(PLATFORM desktop light)_
- `/platform/companies/:id`: cut-off text: a "Skip to main content" _(PLATFORM desktop light)_
- `/platform/help`: cut-off text: a "Skip to main content" _(PLATFORM desktop light)_
- `/platform/incident`: cut-off text: a "Skip to main content" _(PLATFORM desktop light)_
- `/platform/support`: cut-off text: a "Skip to main content" _(PLATFORM desktop light)_
- `/platform/support/:id`: cut-off text: a "Skip to main content" _(PLATFORM desktop light)_
- `/platform/system-health`: cut-off text: a "Skip to main content" _(PLATFORM desktop light)_
- `/platform/translations`: cut-off text: a "Skip to main content" _(PLATFORM desktop light)_
- `/projects`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/projects`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/projects`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/projects/:id`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/projects/:id`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/reports`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/reports`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/reports`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/search`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/search`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/search`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/service`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/service`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/service`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/service/:id`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +3)_
- `/service/:id`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/service/:id`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/settings/advisor`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/settings/advisor`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/settings/advisor`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/settings/audit`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/settings/audit`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/settings/audit`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/settings/channels`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/settings/channels`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/settings/channels`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/settings/company`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/settings/company`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/settings/company`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/settings/crm`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/settings/crm`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/settings/documents`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/settings/documents`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/settings/documents`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/settings/outbound`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/settings/outbound`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/settings/outbound`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/settings/privacy`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/settings/privacy`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/settings/privacy`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/settings/security`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/settings/security`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/settings/security`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/settings/service`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/settings/service`: cut-off text: span "Loading…" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +3)_
- `/settings/service`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/settings/service`: cut-off text: span "Loading…" _(OWNER phone dark, OWNER phone light)_
- `/settings/service`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/settings/service`: cut-off text: span "Loading…" _(OWNER tablet dark, OWNER tablet light)_
- `/settings/templates`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/settings/templates`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/settings/templates`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/settings/templates/:id`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +3)_
- `/settings/templates/:id`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/settings/templates/:id`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/settings/voice`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/settings/voice`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/settings/voice/numbers`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/settings/voice/numbers`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice/numbers`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/support`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/support`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/support`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/support/:id`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +3)_
- `/support/:id`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/support/:id`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/support/new`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/support/new`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/support/new`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/tasks`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/tasks`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/tasks`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/team`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/team`: cut-off text: label "Role of Asha Demo Manager" _(ADMIN desktop light, OWNER desktop dark, OWNER desktop light)_
- `/team`: cut-off text: label "Role of Demo Agent" _(ADMIN desktop light, OWNER desktop dark, OWNER desktop light)_
- `/team`: cut-off text: label "Role of Demo Partner" _(ADMIN desktop light, OWNER desktop dark, OWNER desktop light)_
- `/team`: cut-off text: label "Role of Demo Viewer" _(ADMIN desktop light, OWNER desktop dark, OWNER desktop light)_
- `/team`: cut-off text: label "Role of Demo Admin" _(OWNER desktop dark, OWNER desktop light)_
- `/team`: page scrolls sideways (438px wide in 390px) _(OWNER phone dark, OWNER phone light)_
- `/team`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/team`: cut-off text: label "Role of Asha Demo Manager" _(OWNER phone dark, OWNER phone light)_
- `/team`: cut-off text: label "Role of Demo Admin" _(OWNER phone dark, OWNER phone light)_
- `/team`: cut-off text: label "Role of Demo Agent" _(OWNER phone dark, OWNER phone light)_
- `/team`: cut-off text: label "Role of Demo Partner" _(OWNER phone dark, OWNER phone light)_
- `/team`: cut-off text: label "Role of Demo Viewer" _(OWNER phone dark, OWNER phone light)_
- `/team`: off screen: button "Send invitation" _(OWNER tablet dark, OWNER tablet light)_
- `/team`: page scrolls sideways (828px wide in 820px) _(OWNER tablet dark, OWNER tablet light)_
- `/team`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/team`: cut-off text: label "Role of Asha Demo Manager" _(OWNER tablet dark, OWNER tablet light)_
- `/team`: cut-off text: label "Role of Demo Admin" _(OWNER tablet dark, OWNER tablet light)_
- `/team`: cut-off text: label "Role of Demo Agent" _(OWNER tablet dark, OWNER tablet light)_
- `/team`: cut-off text: label "Role of Demo Partner" _(OWNER tablet dark, OWNER tablet light)_
- `/team`: cut-off text: label "Role of Demo Viewer" _(OWNER tablet dark, OWNER tablet light)_
- `/units/:id`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/units/:id`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/units/:id`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/visits`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/visits`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/visits`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/voice/calls`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/voice/calls`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/voice/calls`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/voice/calls/:id`: cut-off text: a "Skip to main content" _(ADMIN desktop light, MANAGER desktop light, OWNER desktop dark +2)_
- `/voice/calls/:id`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/voice/calls/:id`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/voice/health`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/voice/health`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/voice/health`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_
- `/voice/talk`: cut-off text: a "Skip to main content" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/voice/talk`: cut-off text: a "Skip to main content" _(OWNER phone dark, OWNER phone light)_
- `/voice/talk`: cut-off text: a "Skip to main content" _(OWNER tablet dark, OWNER tablet light)_

### Touch targets under 40px (phone) (519)

- `/`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/`: 52×32 button "Hide" _(OWNER phone dark)_
- `/`: 97×32 button "Check again" _(OWNER phone dark, OWNER phone light)_
- `/`: 154×32 button "Show hidden items (6)" _(OWNER phone light)_
- `/account`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/account`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/account`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/account`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/account`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/account/sessions`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/account/sessions`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/account/sessions`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/account/sessions`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/account/sessions`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/account/sessions`: 125×32 button "Log out all others" _(OWNER phone dark, OWNER phone light)_
- `/account/two-step`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/account/two-step`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/account/two-step`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/account/two-step`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/account/two-step`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/advisor`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/advisor`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/advisor`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/advisor`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/advisor`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/advisor/knowledge`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/advisor/knowledge`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/advisor/knowledge`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/advisor/knowledge`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/advisor/knowledge`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/advisor/knowledge`: 109×34 button "+ Add a FAQ" _(OWNER phone dark, OWNER phone light)_
- `/advisor/knowledge`: 123×34 button "+ Upload a file" _(OWNER phone dark, OWNER phone light)_
- `/advisor/playground`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/advisor/playground`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/advisor/playground`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/advisor/playground`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/advisor/playground`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/advisor/playground`: 66×32 button "Search" _(OWNER phone dark, OWNER phone light)_
- `/billing`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/billing`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/billing`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/billing`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/billing`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/billing/details`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/billing/details`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/billing/details`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/billing/details`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/billing/details`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/billing/invoices`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/billing/invoices`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/billing/invoices`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/billing/invoices`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/billing/invoices`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/billing/invoices/:id`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/billing/invoices/:id`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/billing/invoices/:id`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/billing/invoices/:id`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/billing/invoices/:id`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/billing/plans`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/billing/plans`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/billing/plans`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/billing/plans`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/billing/plans`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/billing/usage`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/billing/usage`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/billing/usage`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/billing/usage`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/billing/usage`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/billing/wallet`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/billing/wallet`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/billing/wallet`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/billing/wallet`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/billing/wallet`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/bookings`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/bookings`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/bookings`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/bookings`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/bookings`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/bookings`: 86×38 button "Bookings" _(OWNER phone dark, OWNER phone light)_
- `/bookings`: 63×38 button "Holds" _(OWNER phone dark, OWNER phone light)_
- `/campaigns`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/campaigns`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/campaigns`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/campaigns`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/campaigns`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/:id`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/:id`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/:id`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/:id`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/:id`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/audiences`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/audiences`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/audiences`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/audiences`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/audiences`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/new`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/new`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/new`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/new`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/campaigns/new`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/contacts`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/contacts`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/contacts`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/contacts`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/contacts`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/contacts`: 132×34 button "+ Add a contact" _(OWNER phone dark, OWNER phone light)_
- `/contacts/:id`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/contacts/:id`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/contacts/:id`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/contacts/:id`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/contacts/:id`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/contacts/:id`: 112×34 button "+ Edit details" _(OWNER phone dark, OWNER phone light)_
- `/contacts/:id`: 164×34 button "+ Record permission" _(OWNER phone dark, OWNER phone light)_
- `/contacts/:id`: 148×32 button "Opt out of everything" _(OWNER phone dark, OWNER phone light)_
- `/contacts/:id`: 141×34 button "+ Add an enquiry" _(OWNER phone dark, OWNER phone light)_
- `/contacts/:id`: 65×32 button "Assign" _(OWNER phone dark, OWNER phone light)_
- `/contacts/:id`: 59×32 button "Share" _(OWNER phone dark, OWNER phone light)_
- `/contacts/:id`: 110×34 button "+ Add a task" _(OWNER phone dark, OWNER phone light)_
- `/contacts/:id`: 49×32 button "Add" _(OWNER phone dark, OWNER phone light)_
- `/contacts/:id`: 66×32 button "Search" _(OWNER phone dark, OWNER phone light)_
- `/data`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/data`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/data`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/data`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/data`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: 81×38 button "Overdue" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: 92×38 button "This week" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: 58×38 button "Later" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: 81×38 button "Finished" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: 74×38 button "Checks" _(OWNER phone dark, OWNER phone light)_
- `/deals`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/deals`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/deals`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/deals`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/deals`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/deals`: 110×34 button "+ Add a deal" _(OWNER phone dark, OWNER phone light)_
- `/deals`: 84×32 button "Save view" _(OWNER phone dark, OWNER phone light)_
- `/deals`: 64×38 button "Board" _(OWNER phone dark, OWNER phone light)_
- `/deals`: 48×38 button "List" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 106×32 button "Change stage" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 97×34 button "+ Edit deal" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 172×34 button "+ Schedule a site visit" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 131×34 button "+ Add evidence" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 160×32 button "Request from customer" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 139×34 button "+ Add a deadline" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 161×34 button "+ Set terms by hand" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 170×32 button "Download evidence pack" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 48×32 button "Ask" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 65×32 button "Assign" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 110×34 button "+ Add a task" _(OWNER phone dark, OWNER phone light)_
- `/deals/:id`: 49×32 button "Add" _(OWNER phone dark, OWNER phone light)_
- `/dev/simulator`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/dev/simulator`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/dev/simulator`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/dev/simulator`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/dev/simulator`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/dev/simulator`: 73×32 button "+60 min" _(OWNER phone dark, OWNER phone light)_
- `/dev/simulator`: 87×32 button "+1440 min" _(OWNER phone dark, OWNER phone light)_
- `/dev/simulator`: 79×32 button "Real time" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 18×40 button "Add" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 18×40 button "Settings" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 18×18 button _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 56×32 button "Week" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 46×32 button "Day" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 105×32 button "Assign owner" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 91×32 button "Columns" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 52×32 button "Prev" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 53×32 button "Next" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 93×32 button "Create item" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: [tab All
  2] 46×32 button "Open menu" _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] 32×32 button "Help" _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] 41×32 button "Notifications (0 unread)" _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] 37×38 button "AOAsha Demo Owner" _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] 69×32 button "Log out" _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] 18×40 button "Add" _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] 18×40 button "Settings" _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] 18×18 button _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] 56×32 button "Week" _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] 46×32 button "Day" _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] 105×32 button "Assign owner" _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] 91×32 button "Columns" _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] 52×32 button "Prev" _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] 53×32 button "Next" _(OWNER phone light)_
- `/dev/ui`: [tab All
  2] 93×32 button "Create item" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] 46×32 button "Open menu" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] 32×32 button "Help" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] 41×32 button "Notifications (0 unread)" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] 37×38 button "AOAsha Demo Owner" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] 69×32 button "Log out" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] 18×40 button "Add" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] 18×40 button "Settings" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] 18×18 button _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] 56×32 button "Week" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] 46×32 button "Day" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] 105×32 button "Assign owner" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] 91×32 button "Columns" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] 52×32 button "Prev" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] 53×32 button "Next" _(OWNER phone light)_
- `/dev/ui`: [tab Open
  1] 93×32 button "Create item" _(OWNER phone light)_
- `/documents`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/documents`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/documents`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/documents`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/documents`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/documents`: 41×38 button "All" _(OWNER phone dark, OWNER phone light)_
- `/documents`: 89×38 button "To review" _(OWNER phone dark, OWNER phone light)_
- `/documents`: 103×38 button "Unassigned" _(OWNER phone dark, OWNER phone light)_
- `/documents`: 130×38 button "Needs attention" _(OWNER phone dark, OWNER phone light)_
- `/documents`: 48×32 button "Ask" _(OWNER phone dark, OWNER phone light)_
- `/documents/:id`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/documents/:id`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/documents/:id`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/documents/:id`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/documents/:id`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/documents/:id`: 31×32 button "1" _(OWNER phone dark, OWNER phone light)_
- `/documents/:id`: 99×32 button "Change type" _(OWNER phone dark, OWNER phone light)_
- `/documents/:id`: 67×32 button "Accept" _(OWNER phone dark, OWNER phone light)_
- `/documents/:id`: 69×32 button "Correct" _(OWNER phone dark, OWNER phone light)_
- `/documents/:id`: 62×32 button "Reject" _(OWNER phone dark, OWNER phone light)_
- `/documents/:id`: 48×32 button "Ask" _(OWNER phone dark, OWNER phone light)_
- `/enquiries/:id`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/enquiries/:id`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/enquiries/:id`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/enquiries/:id`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/enquiries/:id`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/enquiries/:id`: 54×32 button "Save" _(OWNER phone dark, OWNER phone light)_
- `/enquiries/:id`: 91×32 button "Start a deal" _(OWNER phone dark, OWNER phone light)_
- `/enquiries/:id`: 65×32 button "Assign" _(OWNER phone dark, OWNER phone light)_
- `/enquiries/:id`: 49×32 button "Add" _(OWNER phone dark, OWNER phone light)_
- `/inbox`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/inbox`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/inbox`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/inbox`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/inbox`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/journeys`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/journeys`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/journeys`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/journeys`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/journeys`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/journeys/:id`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/journeys/:id`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/journeys/:id`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/journeys/:id`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/journeys/:id`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/journeys/new`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/journeys/new`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/journeys/new`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/journeys/new`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/journeys/new`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/listings`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/listings`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/listings`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/listings`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/listings`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/listings`: 122×34 button "+ Add a listing" _(OWNER phone dark, OWNER phone light)_
- `/messages`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/messages`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/messages`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/messages`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/messages`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/messages/:id`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/messages/:id`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/messages/:id`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/messages/:id`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/messages/:id`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/notifications`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/notifications`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/notifications`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/notifications`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/notifications`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/onboarding`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/onboarding`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/onboarding`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/onboarding`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/onboarding`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/onboarding`: 52×32 button "Hide" _(OWNER phone dark, OWNER phone light)_
- `/onboarding`: 97×32 button "Check again" _(OWNER phone dark, OWNER phone light)_
- `/onboarding`: 155×32 button "Show hidden items (4)" _(OWNER phone light)_
- `/partner-portal`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/partner-portal`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/partner-portal`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/partner-portal`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/partner-portal`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/partners`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/partners`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/partners`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/partners`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/partners`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/partners`: 162×34 button "+ Add a partner firm" _(OWNER phone dark, OWNER phone light)_
- `/projects`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/projects`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/projects`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/projects`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/projects`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/projects`: 129×34 button "+ Add a project" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 138×38 button "Towers and units" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 89×38 button "Price lists" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 122×38 button "Payment plans" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 171×38 button "Brochures and photos" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 100×38 button "Edit project" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 120×34 button "+ Add a tower" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 124×34 button "+ Add one unit" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 60×38 button "Sales" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 139×38 button "Advisor and calls" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 100×38 button "Campaigns" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 100×38 button "Documents" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 99×38 button "Collections" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 93×38 button "Brokerage" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 111×38 button "Service desk" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 58×32 button "Show" _(OWNER phone dark, OWNER phone light)_
- `/search`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/search`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/search`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/search`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/search`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/service`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/service`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/service`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/service`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/service`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/service`: 316×32 button "Create request" _(OWNER phone dark, OWNER phone light)_
- `/service/:id`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/service/:id`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/service/:id`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/service/:id`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/service/:id`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/service/:id`: 55×32 button "Send" _(OWNER phone dark, OWNER phone light)_
- `/service/:id`: 57×32 button "Open" _(OWNER phone dark, OWNER phone light)_
- `/service/:id`: 123×32 button "Waiting on buyer" _(OWNER phone dark, OWNER phone light)_
- `/service/:id`: 79×32 button "Resolved" _(OWNER phone dark, OWNER phone light)_
- `/service/:id`: 66×32 button "Closed" _(OWNER phone dark, OWNER phone light)_
- `/service/:id`: 316×32 button "Add snag" _(OWNER phone dark, OWNER phone light)_
- `/settings/advisor`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/settings/advisor`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/settings/advisor`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/settings/advisor`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/settings/advisor`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/settings/advisor`: 88×32 button "Copy code" _(OWNER phone dark, OWNER phone light)_
- `/settings/advisor`: 72×32 button "Preview" _(OWNER phone dark, OWNER phone light)_
- `/settings/advisor`: 84×32 button "Save slots" _(OWNER phone dark, OWNER phone light)_
- `/settings/audit`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/settings/audit`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/settings/audit`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/settings/audit`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/settings/audit`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/settings/audit`: 76×32 button "Previous" _(OWNER phone dark, OWNER phone light)_
- `/settings/audit`: 53×32 button "Next" _(OWNER phone dark, OWNER phone light)_
- `/settings/channels`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/settings/channels`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/settings/channels`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/settings/channels`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/settings/channels`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/settings/channels`: 71×32 button "Change" _(OWNER phone dark, OWNER phone light)_
- `/settings/channels`: 61×32 button "Pause" _(OWNER phone dark, OWNER phone light)_
- `/settings/channels`: 91×32 button "Disconnect" _(OWNER phone dark, OWNER phone light)_
- `/settings/channels`: 72×32 button "Resume" _(OWNER phone dark, OWNER phone light)_
- `/settings/company`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/settings/company`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/settings/company`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/settings/company`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/settings/company`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 114×38 button "Contact rules" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 126×38 button "Pipeline stages" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 68×38 button "Teams" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 138×38 button "Lead assignment" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 121×38 button "Website forms" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 151×38 button "Do-not-contact list" _(OWNER phone dark, OWNER phone light)_
- `/settings/documents`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/settings/documents`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/settings/documents`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/settings/documents`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/settings/documents`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/settings/outbound`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/settings/outbound`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/settings/outbound`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/settings/outbound`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/settings/outbound`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/settings/privacy`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/settings/privacy`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/settings/privacy`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/settings/privacy`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/settings/privacy`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/settings/security`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/settings/security`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/settings/security`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/settings/security`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/settings/security`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/settings/service`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/settings/service`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/settings/service`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/settings/service`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/settings/service`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/settings/templates`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/settings/templates`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/settings/templates`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/settings/templates`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/settings/templates`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/settings/templates`: 131×34 button "+ New template" _(OWNER phone dark, OWNER phone light)_
- `/settings/templates/:id`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/settings/templates/:id`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/settings/templates/:id`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/settings/templates/:id`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/settings/templates/:id`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/settings/templates/:id`: 185×32 button "Edit (creates a new version)" _(OWNER phone dark, OWNER phone light)_
- `/settings/templates/:id`: 126×32 button "Send a test to me" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice`: 95×32 button "Play a sample in English" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice`: 95×32 button "Play a sample in हिन्दी" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice`: 95×32 button "Play a sample in मराठी" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice`: 72×32 button "Remove" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice`: 91×32 button "Add a word" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice`: 103×32 button "Add a person" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice/numbers`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice/numbers`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice/numbers`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice/numbers`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/settings/voice/numbers`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/support`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/support`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/support`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/support`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/support`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/support/:id`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/support/:id`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/support/:id`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/support/:id`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/support/:id`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/support/new`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/support/new`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/support/new`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/support/new`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/support/new`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/tasks`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/tasks`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/tasks`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/tasks`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/tasks`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/tasks`: 92×38 button "Due today" _(OWNER phone dark, OWNER phone light)_
- `/tasks`: 142×38 button "All my open tasks" _(OWNER phone dark, OWNER phone light)_
- `/tasks`: 176×38 button "Everyone's open tasks" _(OWNER phone dark, OWNER phone light)_
- `/tasks`: 110×34 button "+ Add a task" _(OWNER phone dark, OWNER phone light)_
- `/team`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/team`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/team`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/team`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/team`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/units/:id`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/units/:id`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/units/:id`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/units/:id`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/units/:id`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/visits`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/visits`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/visits`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/visits`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/visits`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/visits`: 172×34 button "+ Schedule a site visit" _(OWNER phone dark, OWNER phone light)_
- `/visits`: 110×32 button "Previous week" _(OWNER phone dark, OWNER phone light)_
- `/visits`: 87×32 button "Next week" _(OWNER phone dark, OWNER phone light)_
- `/voice/calls`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/voice/calls`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/voice/calls`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/voice/calls`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/voice/calls`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/voice/calls`: 66×32 button "Search" _(OWNER phone dark, OWNER phone light)_
- `/voice/calls/:id`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/voice/calls/:id`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/voice/calls/:id`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/voice/calls/:id`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/voice/calls/:id`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/voice/health`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/voice/health`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/voice/health`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/voice/health`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/voice/health`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/voice/talk`: 46×32 button "Open menu" _(OWNER phone dark, OWNER phone light)_
- `/voice/talk`: 32×32 button "Help" _(OWNER phone dark, OWNER phone light)_
- `/voice/talk`: 41×32 button "Notifications (0 unread)" _(OWNER phone dark, OWNER phone light)_
- `/voice/talk`: 37×38 button "AOAsha Demo Owner" _(OWNER phone dark, OWNER phone light)_
- `/voice/talk`: 69×32 button "Log out" _(OWNER phone dark, OWNER phone light)_
- `/voice/talk`: 66×32 button "Search" _(OWNER phone dark, OWNER phone light)_

### Emoji used as icons (220)

- `/`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/account`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/account`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/account/sessions`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/account/sessions`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/account/two-step`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/account/two-step`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/advisor`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/advisor`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/advisor`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/advisor/knowledge`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/advisor/knowledge`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/advisor/knowledge`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/advisor/playground`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/advisor/playground`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/advisor/playground`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/billing`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/billing`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/billing`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/billing/details`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/billing/details`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/billing/details`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/billing/invoices`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/billing/invoices`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/billing/invoices`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/billing/invoices/:id`: button "Notifications (0 unread)" _(OWNER desktop dark, OWNER desktop light, OWNER phone dark +3)_
- `/billing/invoices/:id`: span "🔔" _(OWNER desktop dark, OWNER desktop light, OWNER phone dark +3)_
- `/billing/plans`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/billing/plans`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/billing/plans`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/billing/usage`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/billing/usage`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/billing/usage`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/billing/wallet`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/billing/wallet`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/billing/wallet`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/bookings`: button "Notifications (4 unread)" _(ADMIN desktop light, MANAGER desktop light)_
- `/bookings`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/bookings`: button "Notifications (3 unread)" _(AGENT desktop light)_
- `/bookings`: button "Notifications (0 unread)" _(CHANNEL_PARTNER desktop light, OWNER phone dark, OWNER phone light +1)_
- `/bookings`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER desktop light, OWNER tablet dark +1)_
- `/campaigns`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/campaigns`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/campaigns`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/campaigns/:id`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/campaigns/:id`: span "🔔" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/campaigns/audiences`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/campaigns/audiences`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/campaigns/audiences`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/campaigns/new`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/campaigns/new`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/campaigns/new`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/contacts`: button "Notifications (4 unread)" _(ADMIN desktop light, MANAGER desktop light)_
- `/contacts`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/contacts`: button "Notifications (3 unread)" _(AGENT desktop light)_
- `/contacts`: button "Notifications (0 unread)" _(CHANNEL_PARTNER desktop light, OWNER phone dark, OWNER phone light +1)_
- `/contacts`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER desktop light, OWNER tablet dark +1)_
- `/contacts/:id`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/contacts/:id`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/data`: button "Notifications (4 unread)" _(ADMIN desktop light, MANAGER desktop light)_
- `/data`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/data`: button "Notifications (3 unread)" _(AGENT desktop light)_
- `/data`: button "Notifications (0 unread)" _(CHANNEL_PARTNER desktop light, OWNER phone dark, OWNER phone light +1)_
- `/data`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER desktop light, OWNER tablet dark +1)_
- `/deadlines`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/deadlines`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/deadlines`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/deals`: button "Notifications (4 unread)" _(ADMIN desktop light, MANAGER desktop light)_
- `/deals`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/deals`: button "Notifications (3 unread)" _(AGENT desktop light)_
- `/deals`: button "Notifications (0 unread)" _(CHANNEL_PARTNER desktop light, OWNER phone dark, OWNER phone light +1)_
- `/deals`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER desktop light, OWNER tablet dark +1)_
- `/deals/:id`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/deals/:id`: span "🔔" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/dev/simulator`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/dev/simulator`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/dev/simulator`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/dev/ui`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/dev/ui`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/dev/ui`: [tab All
  2] button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/dev/ui`: [tab All
  2] span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/dev/ui`: [tab Open
  1] button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/dev/ui`: [tab Open
  1] span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +4)_
- `/documents`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/documents`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/documents`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/documents/:id`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/documents/:id`: span "🔔" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/enquiries/:id`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/enquiries/:id`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/inbox`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/inbox`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/inbox`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/journeys`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/journeys`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/journeys`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/journeys/:id`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/journeys/:id`: span "🔔" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/journeys/new`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/journeys/new`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/journeys/new`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/listings`: button "Notifications (4 unread)" _(ADMIN desktop light, MANAGER desktop light)_
- `/listings`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/listings`: button "Notifications (3 unread)" _(AGENT desktop light)_
- `/listings`: button "Notifications (0 unread)" _(CHANNEL_PARTNER desktop light, OWNER phone dark, OWNER phone light +1)_
- `/listings`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER desktop light, OWNER tablet dark +1)_
- `/messages`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/messages`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/messages`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/messages/:id`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/messages/:id`: span "🔔" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/notifications`: button "Notifications (4 unread)" _(ADMIN desktop light, MANAGER desktop light)_
- `/notifications`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/notifications`: button "Notifications (3 unread)" _(AGENT desktop light)_
- `/notifications`: button "Notifications (0 unread)" _(CHANNEL_PARTNER desktop light, OWNER phone dark, OWNER phone light +1)_
- `/notifications`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER desktop light, OWNER tablet dark +1)_
- `/onboarding`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/onboarding`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/partner-portal`: button "Notifications (4 unread)" _(ADMIN desktop light, MANAGER desktop light)_
- `/partner-portal`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/partner-portal`: button "Notifications (3 unread)" _(AGENT desktop light)_
- `/partner-portal`: button "Notifications (0 unread)" _(CHANNEL_PARTNER desktop light, OWNER phone dark, OWNER phone light +1)_
- `/partner-portal`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER desktop light, OWNER tablet dark +1)_
- `/partners`: button "Notifications (4 unread)" _(ADMIN desktop light, MANAGER desktop light)_
- `/partners`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/partners`: button "Notifications (3 unread)" _(AGENT desktop light)_
- `/partners`: button "Notifications (0 unread)" _(CHANNEL_PARTNER desktop light, OWNER phone dark, OWNER phone light +1)_
- `/partners`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER desktop light, OWNER tablet dark +1)_
- `/projects`: button "Notifications (4 unread)" _(ADMIN desktop light, MANAGER desktop light)_
- `/projects`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/projects`: button "Notifications (3 unread)" _(AGENT desktop light)_
- `/projects`: button "Notifications (0 unread)" _(CHANNEL_PARTNER desktop light, OWNER phone dark, OWNER phone light +1)_
- `/projects`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER desktop light, OWNER tablet dark +1)_
- `/projects/:id`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/projects/:id`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/reports`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/reports`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/search`: button "Notifications (4 unread)" _(ADMIN desktop light, MANAGER desktop light)_
- `/search`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/search`: button "Notifications (3 unread)" _(AGENT desktop light)_
- `/search`: button "Notifications (0 unread)" _(CHANNEL_PARTNER desktop light, OWNER phone dark, OWNER phone light +1)_
- `/search`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER desktop light, OWNER tablet dark +1)_
- `/service`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/service`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/service`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/service/:id`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/service/:id`: span "🔔" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/settings/advisor`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/settings/advisor`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/advisor`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/settings/audit`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/audit`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/channels`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/settings/channels`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/channels`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/settings/company`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/company`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/crm`: button "Notifications (4 unread)" _(ADMIN desktop light, MANAGER desktop light)_
- `/settings/crm`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/crm`: button "Notifications (3 unread)" _(AGENT desktop light)_
- `/settings/crm`: button "Notifications (0 unread)" _(CHANNEL_PARTNER desktop light, OWNER phone dark, OWNER phone light +1)_
- `/settings/crm`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER desktop light, OWNER tablet dark +1)_
- `/settings/documents`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/settings/documents`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/documents`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/settings/outbound`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/settings/outbound`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/outbound`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/settings/privacy`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/privacy`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/security`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/security`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/service`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/settings/service`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/service`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/settings/templates`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/settings/templates`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/templates`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/settings/templates/:id`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/settings/templates/:id`: span "🔔" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/settings/voice`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/settings/voice`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/voice`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/settings/voice/numbers`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/settings/voice/numbers`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/settings/voice/numbers`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/support`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/support`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/support`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/support/:id`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/support/:id`: span "🔔" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/support/new`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/support/new`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/support/new`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/tasks`: button "Notifications (4 unread)" _(ADMIN desktop light, MANAGER desktop light)_
- `/tasks`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/tasks`: button "Notifications (3 unread)" _(AGENT desktop light)_
- `/tasks`: button "Notifications (0 unread)" _(CHANNEL_PARTNER desktop light, OWNER phone dark, OWNER phone light +1)_
- `/tasks`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER desktop light, OWNER tablet dark +1)_
- `/team`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/team`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/units/:id`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/units/:id`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/visits`: button "Notifications (4 unread)" _(ADMIN desktop light, MANAGER desktop light)_
- `/visits`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/visits`: button "Notifications (3 unread)" _(AGENT desktop light)_
- `/visits`: button "Notifications (0 unread)" _(CHANNEL_PARTNER desktop light, OWNER phone dark, OWNER phone light +1)_
- `/visits`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER desktop light, OWNER tablet dark +1)_
- `/voice/calls`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/voice/calls`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/voice/calls`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/voice/calls/:id`: button "Notifications (0 unread)" _(ADMIN desktop light, MANAGER desktop light, OWNER desktop dark +6)_
- `/voice/calls/:id`: span "🔔" _(ADMIN desktop light, MANAGER desktop light, OWNER desktop dark +6)_
- `/voice/health`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/voice/health`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/voice/health`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_
- `/voice/talk`: button "Notifications (0 unread)" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +5)_
- `/voice/talk`: span "🔔" _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +8)_
- `/voice/talk`: button "Notifications (13 unread)" _(OWNER desktop dark, OWNER tablet dark, OWNER tablet light)_

### Accessibility (serious and critical) (9)

- `/advisor`: scrollable-region-focusable (serious): 1 element(s) _(OWNER phone light)_
- `/contacts/:id`: scrollable-region-focusable (serious): 1 element(s) _(OWNER phone light)_
- `/data`: scrollable-region-focusable (serious): 1 element(s) _(OWNER phone light)_
- `/deadlines`: scrollable-region-focusable (serious): 1 element(s) _(OWNER phone light)_
- `/partners`: scrollable-region-focusable (serious): 1 element(s) _(OWNER phone light)_
- `/settings/advisor`: scrollable-region-focusable (serious): 1 element(s) _(OWNER phone light)_
- `/settings/audit`: scrollable-region-focusable (serious): 1 element(s) _(OWNER phone light)_
- `/settings/privacy`: scrollable-region-focusable (serious): 1 element(s) _(OWNER phone light)_
- `/voice/calls/:id`: scrollable-region-focusable (serious): 1 element(s) _(OWNER phone light)_

### Console errors and warnings (7)

- `/bookings`: error: Failed to load resource: the server responded with a status of 500 (Internal Server Error) _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/deals/:id`: error: Failed to load resource: the server responded with a status of 500 (Internal Server Error) _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/documents/:id`: error: Failed to load resource: the server responded with a status of 401 (Unauthorized) _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +2)_
- `/partner-portal`: error: Failed to load resource: the server responded with a status of 403 (Forbidden) _(ADMIN desktop light, MANAGER desktop light, OWNER desktop dark +5)_
- `/platform/companies/:id`: error: Failed to load resource: the server responded with a status of 403 (Forbidden) _(PLATFORM desktop light)_
- `/settings/advisor`: warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. _(ADMIN desktop light, OWNER desktop light)_
- `/settings/service`: error: Failed to load resource: the server responded with a status of 500 (Internal Server Error) _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_

### Empty screens although demo data should exist (4)

- `/advisor/sessions/:id`: no record of this kind to open (nothing links to one) _(OWNER desktop dark, OWNER desktop light, OWNER phone dark +3)_
- `/billing/pay/:id`: no record of this kind to open (nothing links to one) _(OWNER desktop dark, OWNER desktop light, OWNER phone dark +3)_
- `/campaigns/:id/edit`: no record of this kind to open (nothing links to one) _(OWNER desktop dark, OWNER desktop light, OWNER phone dark +3)_
- `/dev/ui`: No items yet

Create item _(OWNER desktop dark, OWNER desktop light, OWNER phone dark +3)_
