import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ContactPicker } from "../crm/ContactPicker.tsx";
import { TemplateText } from "./common.tsx";

describe("TemplateText", () => {
  it("shows each fill-in slot as a tag and keeps the rest as text", () => {
    const { container } = render(
      <p>
        <TemplateText text="Dear {{name}}, unit {{ unit }} is booked." />
      </p>,
    );
    const slots = [...container.querySelectorAll("[data-placeholder]")].map((s) => s.textContent);
    expect(slots).toEqual(["{{name}}", "{{ unit }}"]);
    expect(container.textContent).toBe("Dear {{name}}, unit {{ unit }} is booked.");
  });
});

describe("ContactPicker", () => {
  it("can search only once two characters are typed", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ContactPicker value={null} onChange={() => undefined} label="Contact" />
      </QueryClientProvider>,
    );
    const search = screen.getByRole("button");
    expect(search).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Contact"), "A");
    expect(search).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Contact"), "s");
    expect(search).toBeEnabled();
  });
});
