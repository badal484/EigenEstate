# App audit report

Made by `pnpm audit:app` on 2026-12-06 15:37 UTC.
13 passes (role × screen size × theme), 825 screen visits.
Screenshots: [docs/qa/index.html](index.html). Each problem is counted once, however many passes saw it.

## Totals

| Kind | Problems |
| --- | ---: |
| Crashes and error screens | 3 |
| Failed requests | 1 |
| Error messages on screen | 0 |
| Permission problems | 0 |
| Raw keys or broken text | 9 |
| Stuck loading | 0 |
| Buttons that do nothing | 28 |
| Layout (sideways scroll, overflow, cut-off text) | 7 |
| Touch targets under 40px (phone) | 57 |
| Emoji used as icons | 0 |
| Accessibility (serious and critical) | 0 |
| Console errors and warnings | 9 |
| Empty screens although demo data should exist | 4 |

## By module

| Module | crash | failed-request | error-state | permission | raw-text | stuck-loading | dead-button | layout | touch-target | emoji-icon | accessibility | console | empty-list |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| advisor | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 3 | 0 | 0 | 0 | 0 | 1 |
| billing | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| bookings | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 0 | 0 | 0 | 0 |
| campaigns | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 0 | 0 | 0 | 0 | 0 | 1 |
| deadlines | 0 | 0 | 0 | 0 | 0 | 0 | 4 | 0 | 5 | 0 | 0 | 0 | 0 |
| deals | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 3 | 2 | 0 | 0 | 0 | 0 |
| dev | 0 | 0 | 0 | 0 | 3 | 0 | 5 | 0 | 18 | 0 | 0 | 0 | 1 |
| documents | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 0 | 5 | 0 | 0 | 0 | 0 |
| home | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 4 | 0 |
| onboarding | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 4 | 0 |
| platform | 0 | 0 | 0 | 0 | 0 | 0 | 3 | 0 | 4 | 0 | 0 | 0 | 0 |
| projects | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 5 | 0 | 0 | 0 | 0 |
| reports | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 7 | 0 | 0 | 0 | 0 |
| settings | 1 | 1 | 0 | 0 | 6 | 0 | 4 | 0 | 6 | 0 | 0 | 1 | 0 |
| tasks | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 3 | 0 | 0 | 0 | 0 |
| team | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| voice | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 0 | 0 | 0 | 0 | 0 | 0 |

## Problems

### Crashes and error screens (3)

- `/`: error screen shown _(AGENT desktop light, MANAGER desktop light)_
- `/onboarding`: error screen shown _(AGENT desktop light, MANAGER desktop light)_
- `/settings/advisor`: uncaught: Failed to read the 'localStorage' property from 'Window': The document is sandboxed and lacks the 'allow-same-origin' flag. _(ADMIN desktop light, OWNER desktop light)_

### Failed requests (1)

- `/settings/advisor`: GET /api/v1/public/advisor/config → 403 SITE_KEY_INVALID _(ADMIN desktop light, OWNER desktop light)_

### Raw keys or broken text (9)

- `/dev/ui`: button without a name _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +10)_
- `/dev/ui`: [tab All
2] button without a name _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +6)_
- `/dev/ui`: [tab Open
1] button without a name _(ADMIN desktop light, AGENT desktop light, CHANNEL_PARTNER desktop light +6)_
- `/settings/templates/:id`: "{{" in "Hello {{name}},

Congratulations! Your booking of unit {{uni" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/settings/templates/:id`: "}}" in "Hello {{name}},

Congratulations! Your booking of unit {{uni" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/settings/templates/:id`: "{{" in "Dear {{name}}, booking of unit {{unit}} in {{project}} is co" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/settings/templates/:id`: "}}" in "Dear {{name}}, booking of unit {{unit}} in {{project}} is co" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/settings/templates/:id`: "{{" in "Booking confirmed: {{unit}}, {{project}}" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_
- `/settings/templates/:id`: "}}" in "Booking confirmed: {{unit}}, {{project}}" _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light +7)_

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

### Layout (sideways scroll, overflow, cut-off text) (7)

- `/advisor/knowledge`: page scrolls sideways (600px wide in 390px) _(OWNER phone dark)_
- `/advisor/knowledge`: page scrolls sideways (587px wide in 390px) _(OWNER phone light)_
- `/advisor/knowledge`: page scrolls sideways (835px wide in 820px) _(OWNER tablet dark, OWNER tablet light)_
- `/deals`: page scrolls sideways (1625px wide in 1440px) _(ADMIN desktop light, MANAGER desktop light, OWNER desktop dark +1)_
- `/deals`: page scrolls sideways (1377px wide in 390px) _(OWNER phone dark, OWNER phone light)_
- `/deals`: page scrolls sideways (1625px wide in 820px) _(OWNER tablet dark, OWNER tablet light)_
- `/team`: page scrolls sideways (438px wide in 390px) _(OWNER phone dark, OWNER phone light)_

### Touch targets under 40px (phone) (57)

- `/bookings`: 86×38 button "Bookings" _(OWNER phone dark, OWNER phone light)_
- `/bookings`: 63×38 button "Holds" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: 81×38 button "Overdue" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: 92×38 button "This week" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: 58×38 button "Later" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: 81×38 button "Finished" _(OWNER phone dark, OWNER phone light)_
- `/deadlines`: 74×38 button "Checks" _(OWNER phone dark, OWNER phone light)_
- `/deals`: 64×38 button "Board" _(OWNER phone dark, OWNER phone light)_
- `/deals`: 48×38 button "List" _(OWNER phone dark, OWNER phone light)_
- `/dev/ui`: 18×40 button "Add" _(OWNER phone dark, OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: 18×40 button "Settings" _(OWNER phone dark, OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: 18×18 button _(OWNER phone dark, OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: 97×32 button "Columns" _(OWNER phone dark, OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: 52×32 button "Prev" _(OWNER phone dark, OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: 53×32 button "Next" _(OWNER phone dark, OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: [tab All
2] 18×40 button "Add" _(OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: [tab All
2] 18×40 button "Settings" _(OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: [tab All
2] 18×18 button _(OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: [tab All
2] 97×32 button "Columns" _(OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: [tab All
2] 52×32 button "Prev" _(OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: [tab All
2] 53×32 button "Next" _(OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: [tab Open
1] 18×40 button "Add" _(OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: [tab Open
1] 18×40 button "Settings" _(OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: [tab Open
1] 18×18 button _(OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: [tab Open
1] 97×32 button "Columns" _(OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: [tab Open
1] 52×32 button "Prev" _(OWNER phone light, PLATFORM phone light)_
- `/dev/ui`: [tab Open
1] 53×32 button "Next" _(OWNER phone light, PLATFORM phone light)_
- `/documents`: 41×38 button "All" _(OWNER phone dark, OWNER phone light)_
- `/documents`: 89×38 button "To review" _(OWNER phone dark, OWNER phone light)_
- `/documents`: 103×38 button "Unassigned" _(OWNER phone dark, OWNER phone light)_
- `/documents`: 130×38 button "Needs attention" _(OWNER phone dark, OWNER phone light)_
- `/documents/:id`: 31×40 button "1" _(OWNER phone dark, OWNER phone light)_
- `/platform/support`: 57×38 button "Mine" _(PLATFORM phone light)_
- `/platform/support`: 103×38 button "Unassigned" _(PLATFORM phone light)_
- `/platform/support`: 130×38 button "About to be late" _(PLATFORM phone light)_
- `/platform/support`: 78×38 button "All open" _(PLATFORM phone light)_
- `/projects/:id`: 138×38 button "Towers and units" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 89×38 button "Price lists" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 122×38 button "Payment plans" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 171×38 button "Brochures and photos" _(OWNER phone dark, OWNER phone light)_
- `/projects/:id`: 100×38 button "Edit project" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 60×38 button "Sales" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 139×38 button "Advisor and calls" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 100×38 button "Campaigns" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 100×38 button "Documents" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 99×38 button "Collections" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 93×38 button "Brokerage" _(OWNER phone dark, OWNER phone light)_
- `/reports`: 111×38 button "Service desk" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 114×38 button "Contact rules" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 126×38 button "Pipeline stages" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 68×38 button "Teams" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 138×38 button "Lead assignment" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 121×38 button "Website forms" _(OWNER phone dark, OWNER phone light)_
- `/settings/crm`: 151×38 button "Do-not-contact list" _(OWNER phone dark, OWNER phone light)_
- `/tasks`: 92×38 button "Due today" _(OWNER phone dark, OWNER phone light)_
- `/tasks`: 142×38 button "All my open tasks" _(OWNER phone dark, OWNER phone light)_
- `/tasks`: 176×38 button "Everyone's open tasks" _(OWNER phone dark, OWNER phone light)_

### Console errors and warnings (9)

- `/`: error: React has detected a change in the order of Hooks called by %s. This will lead to bugs and errors if not fixed. For more information, read the Rules of Hooks: https://react.dev/link/rules-of-hooks

   _(AGENT desktop light, MANAGER desktop light)_
- `/`: error: Error handled by React Router default ErrorBoundary: Error: Rendered more hooks than during the previous render.
    at updateWorkInProgressHook (http://localhost:5180/node_modules/.vite/deps/react-do _(AGENT desktop light, MANAGER desktop light)_
- `/`: error: %o

%s

%s
 Error: Rendered more hooks than during the previous render.
    at updateWorkInProgressHook (http://localhost:5180/node_modules/.vite/deps/react-dom_client.js?v=f1af8152:6058:19)
    at up _(AGENT desktop light, MANAGER desktop light)_
- `/`: error: React Router caught the following error during render Error: Rendered more hooks than during the previous render.
    at updateWorkInProgressHook (http://localhost:5180/node_modules/.vite/deps/react-d _(AGENT desktop light, MANAGER desktop light)_
- `/onboarding`: error: React has detected a change in the order of Hooks called by %s. This will lead to bugs and errors if not fixed. For more information, read the Rules of Hooks: https://react.dev/link/rules-of-hooks

   _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light)_
- `/onboarding`: error: Error handled by React Router default ErrorBoundary: Error: Rendered more hooks than during the previous render.
    at updateWorkInProgressHook (http://localhost:5180/node_modules/.vite/deps/react-do _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light)_
- `/onboarding`: error: %o

%s

%s
 Error: Rendered more hooks than during the previous render.
    at updateWorkInProgressHook (http://localhost:5180/node_modules/.vite/deps/react-dom_client.js?v=f1af8152:6058:19)
    at up _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light)_
- `/onboarding`: error: React Router caught the following error during render Error: Rendered more hooks than during the previous render.
    at updateWorkInProgressHook (http://localhost:5180/node_modules/.vite/deps/react-d _(ADMIN desktop light, AGENT desktop light, MANAGER desktop light)_
- `/settings/advisor`: error: Failed to load resource: the server responded with a status of 403 (Forbidden) _(ADMIN desktop light, OWNER desktop light)_

### Empty screens although demo data should exist (4)

- `/advisor/sessions/:id`: no record of this kind to open (nothing links to one) _(OWNER desktop dark, OWNER desktop light, OWNER phone dark +3)_
- `/billing/pay/:id`: no record of this kind to open (nothing links to one) _(OWNER desktop dark, OWNER desktop light, OWNER phone dark +3)_
- `/campaigns/:id/edit`: no record of this kind to open (nothing links to one) _(OWNER desktop dark, OWNER desktop light, OWNER phone dark +3)_
- `/dev/ui`: No items yet

Create item _(OWNER desktop dark, OWNER desktop light, OWNER phone dark +3)_
