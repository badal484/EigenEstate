import { QueryClient } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ROLE_PERMISSIONS } from "@eigen/shared";
import { App } from "../../App.tsx";
import { initI18n } from "../../i18n/index.ts";
import { fakeApi, sessionFor } from "../../test/fake-api.ts";

const renderApp = (path: string) =>
  render(
    <App
      initialPath={path}
      queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    />,
  );

afterEach(async () => {
  vi.unstubAllGlobals();
  await initI18n({ lng: "en" });
});

const docId = "66666666-6666-4666-8666-666666666666";
const fieldId = "77777777-7777-4777-8777-777777777777";
const doc = {
  id: docId,
  fileName: "demand-letter.pdf",
  type: "DEMAND_LETTER",
  status: "READY",
  stage: "DONE",
  sensitivity: "NORMAL",
  source: "UPLOAD",
  pageCount: 1,
  languages: ["en"],
  flags: [],
  dealId: null,
  contactId: null,
  bookingId: null,
  parentId: null,
  duplicateOfId: null,
  proposedFields: 1,
  uploadedByUserId: null,
  createdAt: "2026-12-01T05:00:00.000Z",
  pages: [
    {
      pageNumber: 1,
      text: "SPECIMEN. Please pay the amount on or before 20 May 2027.",
      language: "en",
      method: "TEXT_LAYER",
    },
  ],
  fields: [
    {
      id: fieldId,
      key: "dueDate",
      valueType: "DATE",
      value: "2027-05-20",
      displayValue: "20 May 2027",
      quote: "on or before 20 May 2027",
      page: 1,
      confidence: 92,
      status: "PROPOSED",
      flags: [],
      note: null,
      reviewedByUserId: null,
      reviewedAt: null,
    },
  ],
  activity: [],
  linkSuggestions: [],
  failureReason: null,
};

describe("document screens", () => {
  it("the review screen highlights the quote and accepting sends the review", async () => {
    const calls = fakeApi({
      "GET /auth/session": {
        status: 200,
        body: sessionFor({ permissions: [...ROLE_PERMISSIONS.AGENT] }),
      },
      [`GET /documents/${docId}`]: { status: 200, body: doc },
      [`POST /documents/fields/${fieldId}/review`]: {
        status: 200,
        body: { ...doc.fields[0], status: "CONFIRMED" },
      },
    });
    renderApp(`/documents/${docId}`);
    await screen.findByText("Due date");
    await userEvent.click(screen.getByText("20 May 2027"));
    expect(screen.getByText("on or before 20 May 2027", { selector: "mark" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    const review = calls.find((c) => c.path === `/documents/fields/${fieldId}/review`);
    expect(review?.body).toEqual({ action: "ACCEPT" });
  });

  it("a viewer sees the list but not the upload box", async () => {
    fakeApi({
      "GET /auth/session": {
        status: 200,
        body: sessionFor({ permissions: [...ROLE_PERMISSIONS.VIEWER] }),
      },
      "GET /documents": { status: 200, body: { items: [doc] } },
    });
    renderApp("/documents");
    expect(await screen.findByRole("link", { name: "demand-letter.pdf" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Add documents")).not.toBeInTheDocument();
  });
});
