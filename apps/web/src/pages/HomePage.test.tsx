import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.tsx";

function mockFetch(response: { status: number; body: unknown }) {
  const fn = vi.fn(
    async () => new Response(JSON.stringify(response.body), { status: response.status }),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

const healthy = {
  status: 200,
  body: { status: "ok", service: "eigen-api", version: "1.2.3", time: "2026-12-04T10:45:00.000Z" },
};

const renderApp = (path = "/") =>
  render(
    <App
      initialPath={path}
      queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    />,
  );

afterEach(() => vi.unstubAllGlobals());

describe("home page", () => {
  it("shows the API status from /api/v1/health", async () => {
    const fetchMock = mockFetch(healthy);
    renderApp();
    expect(await screen.findByText("API is running")).toBeInTheDocument();
    expect(screen.getByText(/Version 1\.2\.3/)).toBeInTheDocument();
    expect(screen.getByText(/4 Dec 2026, 4:15 pm/)).toBeInTheDocument(); // shown in India time
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v1/health");
    expect(new Headers(init.headers).get("accept-language")).toBe("en");
  });

  it("switches language from the header and shows the status in Hindi", async () => {
    mockFetch(healthy);
    renderApp();
    await screen.findByText("API is running");
    await userEvent.selectOptions(screen.getByLabelText("Language"), "hi");
    expect(await screen.findByText("एपीआई चल रहा है")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Eigen Estate में आपका स्वागत है",
    );
    expect(document.documentElement.lang).toBe("hi");
    expect(localStorage.getItem("eigen.language")).toBe("hi");
  });

  it("shows a clear message when the API is down", async () => {
    mockFetch({
      status: 503,
      body: { error: { code: "NOT_READY", message: "x", requestId: "r" } },
    });
    renderApp();
    expect(await screen.findByText("Cannot reach the API")).toBeInTheDocument();
  });

  it("formats sample values the Indian way", async () => {
    mockFetch(healthy);
    renderApp();
    const table = screen.getByRole("table", { name: /numbers, money and dates/ });
    expect(within(table).getByText("₹1,25,00,000")).toBeInTheDocument();
    expect(within(table).getByText("₹1.25 crore")).toBeInTheDocument();
    expect(within(table).getByText("1,23,45,67,890")).toBeInTheDocument();
  });

  it("shows a translated not-found page", async () => {
    mockFetch(healthy);
    renderApp("/does-not-exist");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });
});
