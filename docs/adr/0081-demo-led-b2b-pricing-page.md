# ADR 0081: Demo-led B2B pricing page and honest website claims

Date: 2026-12-10. Status: accepted.

## Context

Eigen Estate is sold B2B to Indian real estate brokerages, channel partner firms and developers.
The public marketing website (`apps/site`) previously presented pricing like a consumer self-serve
app: fixed monthly prices (`₹2,999`, `₹9,999`) with "Get started" buttons sending visitors
straight to `/signup` and online checkout. B2B real estate buyers expect a live demo, a pilot on
their own leads, and an agreed plan with our team before creating a workspace.

In addition, several lines on the home page and pricing cards did not match what the product and
infrastructure actually do today.

## Decision

1. **Demo-led pricing on the public website (`apps/site`):**
   - Every pricing card on `/` (`/en`) and `/en/pricing` leads with **"Book a demo"** linking to
     `/en/demo`.
   - One quiet secondary link under the pricing cards (`"Already spoke to our team? Create your
workspace"`) points to the existing app sign-up URL for companies that have already agreed on
     a plan.
   - Prices are shown as starting points (`"From ₹2,999 / month"`, `"From ₹9,999 / month"`,
     `"Custom"`), with a single config switch `PRICING_CONFIG.priceDisplay: "from" | "hidden"` in
     `apps/site/src/config/site.ts` (default `"from"`). Setting `"hidden"` replaces all card
     amounts with `"Talk to us"`.
   - In-app billing (`billing_plans`, Razorpay checkout, and `/billing`) is unchanged: companies
     still choose and pay for a plan inside the app after their demo and pilot.

2. **Claims removed or corrected against code and infrastructure:**
   - Removed **"Dedicated account manager"** (Enterprise): we do not have account managers;
     replaced with `"Onboarding and setup with our team"`.
   - Removed **"English and Hindi to start"** (Starter): chat works in all 11 languages with no
     language gate in `packages/shared/src/billing/entitlements.ts`.
   - Updated **Starter AI calls**: Starter includes pay-as-you-go AI voice calls at ₹9/min from
     the prepaid wallet (billing plan v2, ADR 0080).
   - Corrected **"Hands over to your team anytime"** (hero): live transfer happens only when a
     person on the transfer list is available; otherwise the advisor books a callback (ADR 0078,
     ADR 0079). Reworded to `"Books a callback with your team"`.
   - Corrected **"books site visits"** (hero & tour): on calls the advisor qualifies buyers and
     books a callback at the buyer's chosen time, booking a site visit only when the buyer asks
     (ADR 0078). Reworded to `"qualifies buyers and books callbacks and visits for your team"`.
   - Corrected **"introduces itself as your company's AI assistant in every new conversation and
     call"** (FAQ): per ADR 0070, calls do not open with an AI announcement; the advisor never
     claims to be human and answers truthfully when asked.
   - Verified **"Data kept in India"**: production server (`139.84.144.49`, Vultr Bengaluru, IN)
     is in India; kept the India residency claim and removed the unverified `"AWS Mumbai"` parenthetical
     from the draft footer note.

## Consequences

- The owner can toggle `PRICING_CONFIG.priceDisplay` between `"from"` and `"hidden"` in one place
  without touching any page or component.
- All public website claims match the current codebase and infrastructure.
