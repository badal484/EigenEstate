# Events

Every change is announced with an outbox event, written by `emitEvent(tx, ...)` in the same
transaction as the change (sync rule 2). `emitEvent` also writes the audit log entry, so every
event below is in the company's audit log even when no worker handler listens to it yet.

- **Source of truth:** `EVENT_DEFINITIONS` in `packages/shared/src/events.ts` (name, scope and
  payload schema). A unit test fails if an event is missing from this page.
- **Scope:** `organization` events run their handlers inside the company (RLS applies); `user`
  events belong to one person.
- **Payloads hold ids, not personal data** (no names, phones or emails), so they are safe to log.
- **Handlers** are registered in `apps/worker/src/handlers/index.ts`. Every handler is idempotent
  (running it twice does no harm) and has a "runs twice" test.
- **No listener yet** means the event is recorded and audited, and later modules subscribe to it:
  the notification hub (Prompt 4), the AI advisor (Prompts 5 to 8), Document Intelligence
  (Prompt 9), billing and commissions (Prompt 11), reports (Prompt 13) and external CRM sync
  (see docs/architecture.md). Adding a listener never needs a change where the event is written.

## Accounts and sign-in (Prompt 2)

| Event                           | Payload                                             | Worker handlers                           |
| ------------------------------- | --------------------------------------------------- | ----------------------------------------- |
| `user.signed_up`                | `userId` (personal)                                 | email: confirm address                    |
| `user.verification_requested`   | `userId` (personal)                                 | email: confirm address                    |
| `user.email_verified`           | `userId` (personal)                                 | no listener yet                           |
| `user.password_reset_requested` | `userId` (personal)                                 | email: reset link                         |
| `user.password_reset`           | `userId` (personal)                                 | no listener yet                           |
| `user.password_changed`         | `userId` (personal)                                 | no listener yet                           |
| `auth.login_succeeded`          | `userId`, `sessionId`, `newDevice` (personal)       | email: new device (only when `newDevice`) |
| `auth.login_failed`             | `userId`, `reason` (personal)                       | no listener yet                           |
| `auth.locked`                   | `userId`, `until` (personal)                        | no listener yet                           |
| `auth.google_linked`            | `userId` (personal)                                 | no listener yet                           |
| `session.revoked`               | `userId`, `sessionId`, `scope`, `reason` (personal) | no listener yet                           |
| `mfa.enabled`                   | `userId` (personal)                                 | no listener yet                           |
| `mfa.disabled`                  | `userId` (personal)                                 | no listener yet                           |

## Company, team and support (Prompt 2)

| Event                         | Payload                                             | Worker handlers                                                                                                                                                             |
| ----------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organization.created`        | `organizationId`, `name`, `slug`, `createdByUserId` | `audit.organization-created`; `notify.install-templates`: installs the starter message templates; `notify.shared-email`: adds Eigen Estate's shared email sender (ADR 0074) |
| `organization.updated`        | `organizationId`, `changedFields`                   | no listener yet                                                                                                                                                             |
| `organization.suspended`      | `organizationId`, `reason`                          | no listener yet                                                                                                                                                             |
| `organization.reactivated`    | `organizationId`                                    | no listener yet                                                                                                                                                             |
| `member.invited`              | `invitationId`, `role`                              | email: invitation                                                                                                                                                           |
| `member.invite_resent`        | `invitationId`                                      | no listener yet                                                                                                                                                             |
| `member.invite_revoked`       | `invitationId`                                      | no listener yet                                                                                                                                                             |
| `member.joined`               | `membershipId`, `userId`, `role`, `invitationId`    | no listener yet                                                                                                                                                             |
| `member.role_changed`         | `membershipId`, `userId`, `fromRole`, `toRole`      | no listener yet                                                                                                                                                             |
| `member.deactivated`          | `membershipId`, `userId`                            | no listener yet                                                                                                                                                             |
| `member.reactivated`          | `membershipId`, `userId`                            | no listener yet                                                                                                                                                             |
| `member.removed`              | `membershipId`, `userId`                            | no listener yet                                                                                                                                                             |
| `ownership.transferred`       | `fromUserId`, `toUserId`                            | email: ownership                                                                                                                                                            |
| `support_access.granted`      | `grantId`, `expiresAt`                              | email: support access                                                                                                                                                       |
| `support_access.revoked`      | `grantId`                                           | no listener yet                                                                                                                                                             |
| `privacy.request_created`     | `requestId`, `type`                                 | `privacy.process` (builds encrypted ZIP export or schedules 30-day deletion)                                                                                                |
| `privacy.deletion_cancelled`  | `requestId`                                         | no listener yet                                                                                                                                                             |
| `privacy.export_ready`        | `requestId`, `expiresAt`                            | email: short-lived export download link                                                                                                                                     |
| `privacy.export_downloaded`   | `requestId`                                         | no listener yet                                                                                                                                                             |
| `privacy.deletion_completed`  | `requestId`                                         | no listener yet                                                                                                                                                             |
| `privacy.principal_exported`  | `requestId`, `contactId`                            | no listener yet                                                                                                                                                             |
| `privacy.principal_corrected` | `requestId`, `contactId`, `changedFields`           | no listener yet                                                                                                                                                             |
| `privacy.principal_erased`    | `requestId`, `contactId`, `status`                  | no listener yet                                                                                                                                                             |

## CRM settings, teams and scope

| Event                     | Payload                                                | Worker handlers |
| ------------------------- | ------------------------------------------------------ | --------------- |
| `team.created`            | `teamId`                                               | no listener yet |
| `team.updated`            | `teamId`, `memberUserIds`                              | no listener yet |
| `team.deleted`            | `teamId`                                               | no listener yet |
| `member.scope_changed`    | `membershipId`, `managerScope`, `channelPartnerFirmId` | no listener yet |
| `crm_settings.updated`    | `changedFields`                                        | no listener yet |
| `pipeline.updated`        | `stageIds`                                             | no listener yet |
| `assignment_rule.saved`   | `ruleId`                                               | no listener yet |
| `assignment_rule.deleted` | `ruleId`                                               | no listener yet |

## Projects, units, prices and listings

| Event                   | Payload                               | Worker handlers |
| ----------------------- | ------------------------------------- | --------------- |
| `project.created`       | `projectId`                           | no listener yet |
| `project.updated`       | `projectId`, `changedFields`          | no listener yet |
| `tower.saved`           | `towerId`, `projectId`                | no listener yet |
| `unit.created`          | `unitId`, `projectId`                 | no listener yet |
| `units.imported`        | `projectId`, `count`, `importJobId`   | no listener yet |
| `unit.updated`          | `unitId`, `changedFields`             | no listener yet |
| `unit.status_changed`   | `unitId`, `from`, `to`, `reason`      | no listener yet |
| `unit.price_overridden` | `unitId`, `priceMinor`                | no listener yet |
| `price_list.created`    | `priceListId`, `projectId`, `version` | no listener yet |
| `payment_plan.saved`    | `paymentPlanId`, `projectId`          | no listener yet |
| `media.uploaded`        | `fileId`, `entityType`, `entityId`    | no listener yet |
| `listing.created`       | `listingId`                           | no listener yet |
| `listing.updated`       | `listingId`, `changedFields`          | no listener yet |

## Contacts, consent and do-not-contact list

| Event                | Payload                                        | Worker handlers                                                          |
| -------------------- | ---------------------------------------------- | ------------------------------------------------------------------------ |
| `contact.created`    | `contactId`, `source`                          | no listener yet                                                          |
| `contact.updated`    | `contactId`, `changedFields`                   | no listener yet                                                          |
| `contact.assigned`   | `contactId`, `fromUserId`, `toUserId`          | `notify.lead-assigned.contact.assigned`: tells the new owner in the bell |
| `contact.merged`     | `keptContactId`, `mergedContactId`             | no listener yet                                                          |
| `contact.shared`     | `entityType`, `entityId`, `userId`             | no listener yet                                                          |
| `consent.granted`    | `consentId`, `contactId`, `channel`, `purpose` | no listener yet                                                          |
| `consent.withdrawn`  | `consentId`, `contactId`, `channel`, `purpose` | no listener yet                                                          |
| `contact.opted_out`  | `contactId`                                    | no listener yet                                                          |
| `suppression.added`  | `suppressionId`, `kind`                        | no listener yet                                                          |
| `suppression.lifted` | `suppressionId`                                | no listener yet                                                          |

## Enquiries and requirements

| Event                         | Payload                                           | Worker handlers                                                    |
| ----------------------------- | ------------------------------------------------- | ------------------------------------------------------------------ |
| `enquiry.created`             | `enquiryId`, `contactId`                          | no listener yet                                                    |
| `enquiry.updated`             | `enquiryId`, `changedFields`                      | no listener yet                                                    |
| `enquiry.requirement_changed` | `enquiryId`, `version`, `source`, `changedFields` | no listener yet                                                    |
| `enquiry.suggestion_created`  | `enquiryId`, `suggestionId`, `field`              | no listener yet                                                    |
| `enquiry.suggestion_resolved` | `enquiryId`, `suggestionId`, `accepted`           | no listener yet                                                    |
| `enquiry.assigned`            | `enquiryId`, `fromUserId`, `toUserId`             | `notify.lead-assigned.enquiry`: tells the new assignee in the bell |

## Deals, site visits, tasks and timeline

| Event                     | Payload                                     | Worker handlers                                                                                                                                                                             |
| ------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deal.created`            | `dealId`, `stageId`                         | no listener yet                                                                                                                                                                             |
| `deal.updated`            | `dealId`, `changedFields`                   | no listener yet                                                                                                                                                                             |
| `deal.stage_changed`      | `dealId`, `fromStageId`, `toStageId`        | no listener yet                                                                                                                                                                             |
| `deal.assigned`           | `dealId`, `fromUserId`, `toUserId`          | no listener yet                                                                                                                                                                             |
| `site_visit.scheduled`    | `siteVisitId`, `scheduledAt`                | `notify.site-visit-customer.site_visit.scheduled`: confirmation to the customer and reminders 1 day and 2 hours before (through the hub)                                                    |
| `site_visit.rescheduled`  | `siteVisitId`, `scheduledAt`                | `notify.site-visit-customer.site_visit.rescheduled`: cancels the old reminders, sends the new time and new reminders                                                                        |
| `site_visit.completed`    | `siteVisitId`, `status`                     | no listener yet                                                                                                                                                                             |
| `site_visit.reminder_due` | `siteVisitId`                               | `notify.site-visit-staff`: reminds the host (bell and/or email, as they chose)                                                                                                              |
| `task.created`            | `taskId`                                    | no listener yet                                                                                                                                                                             |
| `callback.requested`      | `contactId`, `at`, `summary`, `callerWords` | `crm.callback-schedule`: books (or moves) the contact's timed callback task for their owner or the assignment rules' pick, and tells them (ADR 0078)                                        |
| `options.requested`       | `contactId`, `summary`, `callerWords`       | `crm.options-request`: a HIGH task due today for the contact's owner (or the assignment rules' pick) to send options on WhatsApp, and tells them; one open task per contact (owner, 16 Dec) |
| `task.completed`          | `taskId`                                    | no listener yet                                                                                                                                                                             |
| `activity.logged`         | `activityId`, `type`                        | no listener yet                                                                                                                                                                             |

## Holds and bookings

| Event               | Payload                                      | Worker handlers |
| ------------------- | -------------------------------------------- | --------------- |
| `hold.created`      | `holdId`, `unitId`, `dealId`, `expiresAt`    | no listener yet |
| `hold.released`     | `holdId`, `unitId`                           | no listener yet |
| `hold.expired`      | `holdId`, `unitId`                           | no listener yet |
| `booking.created`   | `bookingId`, `unitId`, `dealId`, `reference` | no listener yet |
| `booking.cancelled` | `bookingId`, `unitId`, `unitStatusAfter`     | no listener yet |

## Channel partners

| Event                        | Payload                                              | Worker handlers |
| ---------------------------- | ---------------------------------------------------- | --------------- |
| `partner_firm.created`       | `firmId`                                             | no listener yet |
| `partner_firm.updated`       | `firmId`, `changedFields`                            | no listener yet |
| `lead.registered`            | `registrationId`, `firmId`, `contactId`, `projectId` | no listener yet |
| `lead.registration_rejected` | `firmId`, `reason`                                   | no listener yet |
| `attribution.recorded`       | `evidenceId`, `dealId`, `firmId`, `kind`             | no listener yet |

## Website lead capture

| Event                      | Payload                                                               | Worker handlers                                                             |
| -------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `lead.captured`            | `contactId`, `enquiryId`, `siteKeyId`, `newContact`, `assignedUserId` | `notify.lead-assigned.lead.captured`: tells the assigned person in the bell |
| `lead_capture_key.created` | `siteKeyId`                                                           | no listener yet                                                             |
| `lead_capture_key.revoked` | `siteKeyId`                                                           | no listener yet                                                             |

## Import and export

| Event              | Payload                                                  | Worker handlers                                                                                      |
| ------------------ | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `import.confirmed` | `importJobId`, `kind`                                    | `crm.import-run`: runs the CSV import in batches; continues an interrupted job, skips a finished one |
| `import.completed` | `importJobId`, `created`, `updated`, `skipped`, `failed` | no listener yet                                                                                      |
| `export.created`   | `entity`, `rows`, `fullPhones`                           | no listener yet                                                                                      |

## Notification hub (Prompt 4)

| Event                         | Payload                                                             | Worker handlers                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `message.queued`              | `messageId`                                                         | `notify.deliver`: claims the message, checks canContact again, sends through the channel adapter, records status |
| `message.blocked`             | `messageId`, `reasons`                                              | no listener yet (shown in the messages log)                                                                      |
| `message.sent`                | `messageId`, `channel`                                              | no listener yet                                                                                                  |
| `message.failed`              | `messageId`, `channel`, `reason`                                    | `notify.failed-alert`: tells the sender (or the contact's owner) in the bell                                     |
| `message.received`            | `messageId`, `contactId`, `conversationId`, `channel`, `newContact` | `notify.inbound-alert`: tells the conversation's assignee in the bell                                            |
| `usage.message_sent`          | `messageId`, `channel`, `costMinor`, `currency`, `month`            | billing: usage record (Prompt 9)                                                                                 |
| `webhook.received`            | `webhookEventId`                                                    | `notify.webhook`: processes the stored provider call once (statuses, incoming messages, template status)         |
| `template.created`            | `templateId`                                                        | no listener yet                                                                                                  |
| `template.version_created`    | `templateId`, `templateVersionId`                                   | no listener yet                                                                                                  |
| `template.submitted`          | `templateVersionId`                                                 | `notify.template-submit`: submits a WhatsApp template to the provider                                            |
| `template.status_changed`     | `templateVersionId`, `status`                                       | no listener yet                                                                                                  |
| `connection.created`          | `connectionId`, `channel`                                           | no listener yet                                                                                                  |
| `connection.updated`          | `connectionId`                                                      | no listener yet                                                                                                  |
| `connection.disconnected`     | `connectionId`                                                      | no listener yet                                                                                                  |
| `connection.circuit_opened`   | `connectionId`, `pausedUntil`                                       | `notify.circuit-alert`: alerts owners and administrators in the bell                                             |
| `conversation.assigned`       | `conversationId`, `assignedUserId`                                  | no listener yet                                                                                                  |
| `conversation.status_changed` | `conversationId`, `status`                                          | no listener yet                                                                                                  |
| `notification.created`        | `notificationId`, `userId`, `kind`                                  | no listener yet (the bell updates live through the database notification channel)                                |
| `messaging_settings.updated`  | (none)                                                              | no listener yet                                                                                                  |

## Scheduled jobs (not events)

| Job                      | When             | What it does                                                                                                                                                       |
| ------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `crm-tick`               | every minute     | ends holds whose time is up (writes `hold.expired`, unit back to AVAILABLE) and writes `site_visit.reminder_due` for visits whose reminder time has come           |
| `nightly-reconciliation` | 02:30 India time | reports failed and stuck outbox events, and CRM records that disagree (unit status against holds and bookings, imports stuck while running) for a person to decide |

## AI advisor (Prompt 5)

| Event                      | Payload                                       | Worker handlers                                                 |
| -------------------------- | --------------------------------------------- | --------------------------------------------------------------- |
| `advisor.session_started`  | `sessionId`, `channel`                        | no listener yet                                                 |
| `advisor.turn_completed`   | `sessionId`, `turnId`, `outcome`, `grounding` | no listener yet (reports, Prompt 13)                            |
| `advisor.handover`         | `sessionId`, `toUserId`, `reason`             | no listener yet (the person is alerted in the same transaction) |
| `advisor.handed_back`      | `sessionId`, `byUserId`                       | no listener yet                                                 |
| `advisor.draft_reviewed`   | `sessionId`, `messageId`, `decision`          | no listener yet                                                 |
| `advisor.feedback_given`   | `messageId`, `feedback`                       | no listener yet                                                 |
| `advisor.settings_updated` | none                                          | no listener yet                                                 |
| `advisor.budget_alert`     | `month`, `level` (80 or 100)                  | no listener yet (admins are alerted in the same transaction)    |

| `usage.ai_turn` | `turnId`, `model`, `inputTokens`, `outputTokens`, `costMinor`, `currency`, `month` | billing: usage record (Prompt 9) |
| `knowledge.source_created` | `sourceId`, `kind` | `advisor.knowledge-index`: indexes the source (text, chunks, vectors) |
| `knowledge.source_updated` | `sourceId` | `advisor.knowledge-index`: indexes it again (unchanged text is not embedded again) |
| `knowledge.source_deleted` | `sourceId` | no listener yet (chunks are deleted with the source) |
| `knowledge.source_indexed` | `sourceId`, `status` | no listener yet |
| `visit_slots.updated` | `projectId` | no listener yet |

## Voice advisor (Prompt 6)

| Event                    | Payload                                                                                       | Listeners                                                                                                                                             |
| ------------------------ | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `call.requested`         | `callId`, `requestedByUserId`                                                                 | worker: checks canContact and the number series again, then dials (LiveKit SIP)                                                                       |
| `call.started`           | `callId`, `direction`                                                                         | no listener yet                                                                                                                                       |
| `call.ended`             | `callId`, `status`                                                                            | worker: after-call work (summary, requirements, next-step task, timeline, usage); campaign enrollment and journey step continue (retry, done or stop) |
| `call.after_call_done`   | `callId`, `outcome`                                                                           | worker: a campaign call marked wrong number suppresses that phone                                                                                     |
| `call.recording_deleted` | `callId`                                                                                      | no listener yet                                                                                                                                       |
| `call.webhook_received`  | `webhookId`, `source` (PLIVO or LIVEKIT)                                                      | worker: applies the call status, duration and telephony cost                                                                                          |
| `voice.settings_updated` | none                                                                                          | no listener yet                                                                                                                                       |
| `voice.number_changed`   | `phoneNumberId`, `change`                                                                     | no listener yet                                                                                                                                       |
| `usage.recorded`         | `kind` (VOICE_MINUTES, CAMPAIGN_CONTACTS, JOURNEY_STEPS), `sourceId`, `quantity`, `costMinor` | billing: usage record (Prompt 9)                                                                                                                      |

The advisor also listens to existing events: `message.received` (`advisor.inbound`: queues an
AI turn for WhatsApp when the company turned the advisor on), and `project.created`,
`project.updated`, `unit.created`, `unit.status_changed` (`advisor.project-knowledge`: refreshes
the project's automatic knowledge source).

## Campaigns and journeys (Prompt 7)

Campaign and journey sends themselves are hub messages (`message.*`) and calls (`call.*`); a
campaign message has priority BULK and emits no `message.queued` (the notify tick delivers it).

| Event                       | Payload                                                                                                      | Listeners                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `audience.created`          | `audienceId`                                                                                                 | no listener yet                                                                   |
| `audience.updated`          | `audienceId`                                                                                                 | no listener yet                                                                   |
| `campaign.created`          | `campaignId`                                                                                                 | no listener yet                                                                   |
| `campaign.updated`          | `campaignId`                                                                                                 | no listener yet                                                                   |
| `campaign.submitted`        | `campaignId`                                                                                                 | no listener yet (people who can approve get a team alert in the same transaction) |
| `campaign.approved`         | `campaignId`, `approvedByUserId`                                                                             | no listener yet                                                                   |
| `campaign.launched`         | `campaignId`, `enrolled`                                                                                     | no listener yet                                                                   |
| `campaign.paused`           | `campaignId`, `reason` (MANUAL, OPT_OUTS_HIGH, FAILURES_HIGH, QUALITY_DROPPED, BUDGET_REACHED, NO_CALLER_ID) | no listener yet (admins get a team alert for automatic pauses)                    |
| `campaign.resumed`          | `campaignId`                                                                                                 | no listener yet                                                                   |
| `campaign.stopped`          | `campaignId`, `cancelled`                                                                                    | no listener yet                                                                   |
| `campaign.completed`        | `campaignId`                                                                                                 | no listener yet                                                                   |
| `campaign.speed_changed`    | `campaignId`, `perMinute`                                                                                    | no listener yet                                                                   |
| `campaign.test_sent`        | `campaignId`, `messageIds`                                                                                   | no listener yet                                                                   |
| `campaign.results_exported` | `campaignId`                                                                                                 | no listener yet (the audit row is the record)                                     |
| `journey.created`           | `journeyId`                                                                                                  | no listener yet                                                                   |
| `journey.version_created`   | `journeyId`, `versionId`, `version`                                                                          | no listener yet                                                                   |
| `journey.status_changed`    | `journeyId`, `status`, `reason`                                                                              | no listener yet                                                                   |
| `journey.enrolled`          | `journeyId`, `enrollmentId`, `contactId`                                                                     | no listener yet                                                                   |
| `journey.exited`            | `journeyId`, `enrollmentId`, `reason`                                                                        | no listener yet                                                                   |
| `journey.person_removed`    | `journeyId`, `enrollmentId`                                                                                  | no listener yet (a person took them out by hand; audited)                         |
| `journey.enrollments_moved` | `journeyId`, `toVersionId`, `count`                                                                          | no listener yet                                                                   |
| `outbound.settings_updated` | none                                                                                                         | no listener yet                                                                   |
| `outbound.stop_all_changed` | `stopAll`                                                                                                    | no listener yet (checked before every send and dial)                              |
| `booking.payment_recorded`  | `bookingPaymentId`, `bookingId`                                                                              | worker: wakes the contact's journeys so "payment recorded" ends the reminders     |

Journey triggers listen to existing events: `organization.created` (installs the six starter
journeys, OFF), `lead.captured`, `enquiry.created`, `site_visit.scheduled`,
`site_visit.completed` (completed or no-show) and `booking.created`. Exits listen to
`message.received`, `deal.stage_changed`, `contact.opted_out`, `consent.withdrawn` (a "don't
call" stops every campaign and journey for that contact) and `booking.payment_recorded`.

## Documents, deadlines and brokerage (Prompt 8)

| Event                         | Payload                             | Worker handlers                                                                                                                                                        |
| ----------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `document.received`           | `documentId`, `source`              | worker: runs the pipeline (scan first, then encrypt, read, mask, classify, link, extract)                                                                              |
| `document.read`               | `documentId`, `pages`               | no listener yet (usage for billing is recorded with it)                                                                                                                |
| `document.classified`         | `documentId`, `type`, `confidence`  | no listener yet                                                                                                                                                        |
| `document.linked`             | `documentId`, `dealId`, `contactId` | worker: checklist items and consistency checks for the deal                                                                                                            |
| `document.extracted`          | `documentId`, `runId`, `fields`     | worker: tells the deal owner that values are waiting for review                                                                                                        |
| `document.original_viewed`    | `documentId`, `reason`              | no listener (the audit row is the record: someone with `documents.view_identity` opened a kept unmasked original)                                                      |
| `document.needs_attention`    | `documentId`, `reason`              | worker: password, better copy or held email; asks a WhatsApp sender for a better copy through the hub                                                                  |
| `field.confirmed`             | `documentId`, `fieldId`, `key`      | worker: legal rule engine (deadlines), brokerage terms, completes deadlines, consistency checks                                                                        |
| `field.rejected`              | `documentId`, `fieldId`, `key`      | no listener yet                                                                                                                                                        |
| `deadline.created`            | `deadlineId`, `kind`                | worker: a buyer INSTALMENT already due within the window enters the payment reminders journey (keyed by deadline, so once); team reminders come from the deadline tick |
| `deadline.overdue`            | `deadlineId`, `kind`                | worker: consistency checks (possession passed)                                                                                                                         |
| `deadline.completed`          | `deadlineId`, `kind`, `how`         | worker: ends payment-reminder journeys for that instalment                                                                                                             |
| `check.failed`                | `checkId`, `code`, `dealId`         | no listener yet (the task and in-app alert are made with the check)                                                                                                    |
| `brokerage.invoiceable`       | `brokerageItemId`, `dealId`         | no listener yet (the "raise the invoice" reminder goes with the change)                                                                                                |
| `brokerage.paid`              | `brokerageItemId`, `dealId`         | no listener yet                                                                                                                                                        |
| `evidence_pack.created`       | `dealId`, `manifestSha256`, `files` | no listener yet (the audit row is the record)                                                                                                                          |
| `booking.registered`          | `bookingId`, `documentId`           | worker: brokerage becomes invoiceable, registration deadline completes                                                                                                 |
| `booking.possession_recorded` | `bookingId`                         | worker: legal rules (possession) and the occupancy certificate check                                                                                                   |

Existing events the document module listens to: `booking.created` (instalment deadlines from the
payment schedule, TDS rule, the expected-documents checklist), `booking.payment_recorded` (closes
the matching instalment, TDS deposit deadlines), `booking.cancelled` (brokerage cancelled or
"check clawback") and `message.received` (WhatsApp files become documents).

## Billing (Prompt 9)

Billing events are written in the same transaction as the change (plan, payment, wallet entry,
invoice). The worker records usage from the existing usage events and sends the alerts through
the hub (purpose ACCOUNT) to the OWNER and everyone with `billing.view`, each once per event.

| Event                  | Payload                                             | Listeners                                                                                        |
| ---------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `subscription.started` | `planId`, `interval`, `invoiceId`                   | no listener yet (sent when the first plan payment is confirmed, with its paid invoice, ADR 0075) |
| `subscription.changed` | `planId`, `interval`, `effective`                   | no listener yet (NOW for an upgrade with its invoice, ADR 0067; else the next invoice)           |
| `payment.requested`    | `paymentId`, `purpose` (INVOICE, TOPUP, PLAN_START) | worker billing tick: creates the provider's payment link (outside any transaction, once)         |
| `payment.succeeded`    | `paymentId`, `invoiceId`, `purpose`, `amountMinor`  | worker: "payment received" alert, entitlement cache cleared                                      |
| `payment.failed`       | `paymentId`, `invoiceId`, `reason`                  | worker: "payment did not go through" alert with a retry link                                     |
| `wallet.credited`      | `entryId`, `amountMinor`, `reason`                  | no listener yet (the ledger row is the record)                                                   |
| `wallet.debited`       | `entryId`, `amountMinor`, `reason`                  | no listener yet (the ledger row is the record)                                                   |
| `wallet.low`           | `balanceMinor`, `empty`                             | worker: "wallet low" or "wallet empty" alert                                                     |
| `entitlement.blocked`  | `action`, `reason`                                  | worker: "paused by billing" alert (at most once an hour per action and reason)                   |
| `invoice.issued`       | `invoiceId`, `purpose`                              | worker billing tick: encrypted PDF stored, invoice email sent once                               |
| `credit_note.issued`   | `invoiceId`, `forInvoiceId`                         | worker billing tick: encrypted PDF stored                                                        |
| `account.restricted`   | `status`, `reason`                                  | worker: "account restricted" alert (not for staff suspension), cache cleared                     |
| `account.restored`     | `status`, `reason`                                  | worker: "everything is running again" alert, cache cleared                                       |
| `usage.limit_reached`  | `meter`, `level`, `period`                          | worker: 80% or 100% usage alert (once per meter, level and month)                                |

Existing events billing listens to: `usage.ai_turn` (AI replies, playground excluded) and
`usage.recorded` (AI call minutes, document pages, campaign sends; journey steps are not metered).

## Support, service desk and reports (Prompt 10)

Ticket and service desk events are written in the same transaction as the change. Customer and
team notifications go through the hub: tickets with purpose ACCOUNT, buyer updates with purpose
SERVICE (canContact, the buyer's language), each keyed by the event so a retry never sends twice.

| Event                          | Payload                                    | Listeners                                                     |
| ------------------------------ | ------------------------------------------ | ------------------------------------------------------------- |
| `ticket.created`               | `ticketId`, `number`, `source`, `priority` | email to the requester (received, promised time)              |
| `ticket.replied`               | `ticketId`, `messageId`, `author`          | staff reply: email and in-app to requester and watchers       |
| `ticket.status_changed`        | `ticketId`, `from`, `to`                   | resolved: CSAT request to the requester                       |
| `ticket.sla_breached`          | `ticketId`, `level`                        | none (the staff console shows breaching tickets first)        |
| `proactive_alert.opened`       | `alertId`, `kind`, `severity`              | in-app to the people with the alert's permission              |
| `proactive_alert.resolved`     | `alertId`, `kind`                          | none (the alert card disappears)                              |
| `service_request.created`      | `requestId`, `category`, `source`          | buyer "received" update with the reference and promised time  |
| `service_request.updated`      | `requestId`, `kind`, `messageId`           | buyer update ("update" or "waiting on you") for staff replies |
| `service_request.resolved`     | `requestId`                                | buyer "resolved" update with a CSAT request                   |
| `service_request.sla_breached` | `requestId`                                | in-app to the assignee and managers                           |
| `snag.reported`                | `snagId`, `requestId`                      | none (shown on the snag list)                                 |
| `snag.fixed`                   | `snagId`, `requestId`                      | buyer update asking them to check the fix                     |
| `complaint.flagged`            | `requestId`, `terms`                       | in-app (HIGH) to managers at once                             |
| `weekly_report.sent`           | `week`, `recipients`                       | none (records that the Monday summary went out once)          |
