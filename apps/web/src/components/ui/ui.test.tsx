import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../lib/theme.tsx";
import { ThemeToggle } from "../layout/ThemeToggle.tsx";
import { Button } from "./Button.tsx";
import { Input } from "./Input.tsx";
import { Table } from "./Table.tsx";
import { ToastProvider, useToast } from "./Toast.tsx";

describe("Button", () => {
  it("works with the keyboard", async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Save" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("is disabled and busy while loading", () => {
    render(<Button loading>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
  });
});

describe("Input", () => {
  it("is labelled and announces errors", () => {
    render(<Input label="Phone" hint="With country code" error="Not a valid phone number" />);
    const input = screen.getByLabelText("Phone");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("With country code Not a valid phone number");
  });
});

describe("Table", () => {
  it("has a caption and column headers, and an empty state", () => {
    render(
      <Table
        caption="Leads"
        columns={[{ key: "name", header: "Name", cell: (r: { name: string }) => r.name }]}
        rows={[]}
        rowKey={(r) => r.name}
      />,
    );
    expect(screen.getByRole("table", { name: "Leads" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Name" })).toBeInTheDocument();
    expect(screen.getByText("Nothing to show yet")).toBeInTheDocument();
  });
});

describe("Toast", () => {
  function Trigger() {
    const toast = useToast();
    return (
      <>
        <button onClick={() => toast.show("Saved", "success")}>ok</button>
        <button onClick={() => toast.show("Failed", "error")}>fail</button>
      </>
    );
  }

  it("announces messages and can be dismissed by keyboard", async () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByText("ok"));
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
    await userEvent.click(screen.getByText("fail"));
    expect(screen.getByRole("alert")).toHaveTextContent("Failed");
    const dismiss = screen.getAllByRole("button", { name: "Dismiss notification" })[1]!;
    dismiss.focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("Theme", () => {
  it("toggles dark mode and remembers it", async () => {
    render(
      <ThemeProvider>
        <ThemeToggle />
      </ThemeProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Switch to dark mode" }));
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem("eigen.theme")).toBe("dark");
    expect(screen.getByRole("button", { name: "Switch to light mode" })).toBeInTheDocument();
  });
});
