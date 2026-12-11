# ADR 0084: The CSV import adds the projects people enquired about

Date: 2026-12-11. Status: accepted (owner decision).

## Context

Lead lists from portals and ad forms carry the project each person asked about ("Sattva La
Vita", "Brigade Cosmopolis | Brigade Cosmopolis Bangalore"). The import had no column for it, so
teams put it in Notes, and the advisor opened calls with "You'd enquired about a property"
instead of the project's name (owner, 11 Dec). Companies that sell for others (channel partners)
often have no projects set up at all, and the same project arrives spelled several ways.

## Decision

- Contact and enquiry imports get an optional **Project** column (also matched from "Property",
  "Project name"...).
- A cell names a project unless it is empty, "Others"/"NA"-like, a requirement ("3 BHK apartment
  in Whitefield") or a whole builder ("Prestige projects") (`projectNameFromCell`). Projects are
  matched however they are written (case, spaces, hyphens: `projectKey`); a missing one is added
  once, as `REPRESENTED`, with the row's city or the company's first service city, and the team
  completes it later. Adding a project needs `properties.edit`; without it the row is refused
  (`PROJECT_NOT_FOUND`). A dry run adds nothing.
- The person's latest enquiry gets the project as an interest; with no enquiry, an `IMPORT`
  enquiry is opened with the purpose still unconfirmed, so the advisor still asks it.
- Prompt v17 (calls): asked "which property?" the advisor names only that project, and leaves
  its price, size or location to the team. A company in one city opens with "a property in
  <city>".
- The opening never names the project (owner, 11 Dec, the same afternoon: "don't tell them the
  property name in advance, only if they ask"); the briefing keeps it for when they ask.

## Consequences

- Imports can create projects with only a name and a city; the Properties page shows them for
  the team to fill in. Typos stay as typed (the owner can rename a project).
- Re-importing the same file changes nothing (the interest is added once).
