# 0018. CSV imports: preview first, run in the worker, file kept in the job row

- **Status:** accepted
- **Date:** 2026-12-06

## Decision

- Import is three steps: **upload** (the API reads headers and the first rows and suggests a
  column mapping), **check** (a dry run that validates every row and offers an error report as
  CSV), and **confirm**. Nothing is saved before confirm.
- On confirm the API writes `import.confirmed`; the worker runs the import in batches and saves
  progress after each batch, so the screen shows progress and an interrupted job continues where
  it stopped. Running the handler twice does no harm.
- The uploaded text is stored **in the import job row** (max 5 MB, 20,000 rows) until the job
  finishes, then cleared. The worker has no file-storage access yet, and this keeps the step
  inside one database transaction model. Large media still go to file storage.
- Duplicate phone numbers, chosen per import:
  - **Skip:** the existing contact is left as it is.
  - **Fill empty fields:** only empty fields of the existing contact are filled; nothing is
    overwritten (sync rule 4).
  - **Create new:** because a phone belongs to exactly one contact, rows with an existing phone
    are reported as errors; enquiry rows are added to the existing contact.
- Unit imports create missing towers by name and never overwrite an existing unit's data.

## Consequences

- To keep bursts of events (imports, bulk edits) moving, the worker fetches up to 50 outbox
  events per poll every 0.5 s (was 10 per second).
