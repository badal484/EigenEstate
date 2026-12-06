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
      hasImage: false,
      maskedBoxes: [],
      blocks: [],
    },
  ],
  originalViewable: false,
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

  it("the masked page image shows the selected value's quote; no original button by default", async () => {
    const withImage = {
      ...doc,
      pages: [
        {
          ...doc.pages[0],
          hasImage: true,
          blocks: [
            { text: "SPECIMEN.", box: { x1: 0.05, y1: 0.1, x2: 0.5, y2: 0.13 } },
            {
              text: "Please pay the amount on or before 20 May 2027.",
              box: { x1: 0.05, y1: 0.2, x2: 0.9, y2: 0.23 },
            },
          ],
        },
      ],
    };
    fakeApi({
      "GET /auth/session": {
        status: 200,
        body: sessionFor({ permissions: [...ROLE_PERMISSIONS.AGENT] }),
      },
      [`GET /documents/${docId}`]: { status: 200, body: withImage },
    });
    const { container } = renderApp(`/documents/${docId}`);
    const img = await screen.findByRole("img", { name: "Masked image of page 1" });
    expect(img.getAttribute("src")).toBe(`/api/v1/documents/${docId}/pages/1/image`);
    expect(container.querySelectorAll("[data-quote-box]")).toHaveLength(0);
    await userEvent.click(screen.getByText("20 May 2027"));
    const boxes = container.querySelectorAll<HTMLElement>("[data-quote-box]");
    expect(boxes).toHaveLength(1);
    expect(boxes[0]!.style.top).toBe("20%");
    expect(screen.queryByRole("button", { name: "Open the unmasked original" })).toBeNull();
  });

  it("someone allowed sees the audited original button", async () => {
    const calls = fakeApi({
      "GET /auth/session": {
        status: 200,
        body: sessionFor({ permissions: [...ROLE_PERMISSIONS.OWNER] }),
      },
      [`GET /documents/${docId}`]: { status: 200, body: { ...doc, originalViewable: true } },
    });
    renderApp(`/documents/${docId}`);
    expect(
      await screen.findByRole("button", { name: "Open the unmasked original" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/recorded in the audit log/).length).toBeGreaterThan(0);
    expect(calls.some((c) => c.path.endsWith("/original"))).toBe(false);
  });

  it("the allowance banner warns from 80% and says when pages are used up", async () => {
    const settings = (used: number) => ({
      status: 200,
      body: { monthlyPageAllowance: 100, pagesUsedThisMonth: used },
    });
    fakeApi({
      "GET /auth/session": {
        status: 200,
        body: sessionFor({ permissions: [...ROLE_PERMISSIONS.VIEWER] }),
      },
      "GET /documents": { status: 200, body: { items: [] } },
      "GET /documents/settings": settings(85),
    });
    const first = renderApp("/documents");
    expect(await screen.findByText(/85 of this month's 100 document pages/)).toBeInTheDocument();
    first.unmount();
    fakeApi({
      "GET /auth/session": {
        status: 200,
        body: sessionFor({ permissions: [...ROLE_PERMISSIONS.VIEWER] }),
      },
      "GET /documents": { status: 200, body: { items: [] } },
      "GET /documents/settings": settings(100),
    });
    renderApp("/documents");
    expect(await screen.findByText(/pages are used up/)).toBeInTheDocument();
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
