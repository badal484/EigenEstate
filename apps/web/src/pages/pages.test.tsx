import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.tsx";
import { fakeApi, healthy, organization, sessionFor, unauthenticated } from "../test/fake-api.ts";

const renderApp = (path = "/") =>
  render(
    <App
      initialPath={path}
      queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    />,
  );

afterEach(() => vi.unstubAllGlobals());

describe("signed out", () => {
  it("sends people to the login page", async () => {
    fakeApi({ "GET /auth/session": unauthenticated });
    renderApp("/team");
    expect(await screen.findByRole("heading", { name: "Log in" })).toBeInTheDocument();
  });

  it("logs in, sending the CSRF header, then shows the home page", async () => {
    let signedIn = false;
    const calls = fakeApi({
      "GET /auth/session": () => (signedIn ? { status: 200, body: sessionFor() } : unauthenticated),
      "GET /auth/csrf": { status: 200, body: { csrfToken: "csrf-test-token" } },
      "POST /auth/login": () => {
        signedIn = true;
        return { status: 200, body: { status: "SIGNED_IN" } };
      },
      "GET /organization": { status: 200, body: organization },
      "GET /health": healthy,
    });
    renderApp("/login");
    await userEvent.type(
      await screen.findByLabelText("Email address"),
      "owner@asha-realty.example.com",
    );
    await userEvent.type(screen.getByLabelText("Password"), "Sunlit-Courtyard-2026");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByRole("heading", { name: "Welcome, Asha Owner" })).toBeInTheDocument();
    expect(await screen.findByText("Connect WhatsApp")).toBeInTheDocument();
    expect(await screen.findByText("API is running")).toBeInTheDocument();
    const login = calls.find((c) => c.method === "POST" && c.path === "/auth/login")!;
    expect(login.headers.get("x-csrf-token")).toBe("csrf-test-token");
    expect(login.body).toEqual({
      email: "owner@asha-realty.example.com",
      password: "Sunlit-Courtyard-2026",
    });
  });

  it("shows the API's error message when login fails", async () => {
    fakeApi({
      "GET /auth/session": unauthenticated,
      "GET /auth/csrf": { status: 200, body: { csrfToken: "x" } },
      "POST /auth/login": {
        status: 401,
        body: {
          error: {
            code: "INVALID_CREDENTIALS",
            message: "Incorrect email or password.",
            requestId: "r",
          },
        },
      },
    });
    renderApp("/login");
    await userEvent.type(await screen.findByLabelText("Email address"), "a@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "whatever-123");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect email or password.");
  });

  it("sign-up shows password strength and problems, and needs the terms", async () => {
    fakeApi({ "GET /auth/session": unauthenticated });
    renderApp("/signup");
    await userEvent.type(await screen.findByLabelText("Full name"), "Meera Shah");
    await userEvent.type(screen.getByLabelText("Password"), "meera12");
    expect(screen.getByText(/Use at least 10 characters/)).toBeInTheDocument();
    expect(screen.getByText(/Do not use your name/)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("Password"));
    await userEvent.type(screen.getByLabelText("Password"), "Copper-Lantern-Harbour-88");
    expect(screen.getByText("Strength: strong")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Please accept the Terms");
  });

  it("the login page stays in English without a language switcher", async () => {
    fakeApi({ "GET /auth/session": unauthenticated });
    renderApp("/login");
    expect(await screen.findByRole("heading", { name: "Log in" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Language")).toBeNull();
    expect(document.documentElement.lang).toBe("en");
  });
});

describe("signed in", () => {
  it("asks for the two-step code first when it is pending", async () => {
    fakeApi({ "GET /auth/session": { status: 200, body: sessionFor({ twoStepPending: true }) } });
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Two-step login" })).toBeInTheDocument();
    expect(screen.getByLabelText("Code")).toBeInTheDocument();
  });

  it("sends a person who must use two-step login to the setup page", async () => {
    fakeApi({
      "GET /auth/session": { status: 200, body: sessionFor({ twoStepSetupRequired: true }) },
    });
    renderApp("/team");
    expect(await screen.findByText(/required for your account/)).toBeInTheDocument();
  });

  it("starts the company wizard when there is no company yet", async () => {
    fakeApi({ "GET /auth/session": { status: 200, body: sessionFor({ org: null }) } });
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Set up your company" })).toBeInTheDocument();
    expect(screen.getByLabelText("Company name")).toBeInTheDocument();
    expect(screen.getByLabelText("GSTIN")).toBeInTheDocument();
  });

  it("checks GSTIN in the browser before sending", async () => {
    const calls = fakeApi({
      "GET /auth/session": { status: 200, body: sessionFor({ org: null }) },
    });
    renderApp("/onboarding");
    await userEvent.type(await screen.findByLabelText("Company name"), "Asha Realty");
    await userEvent.type(screen.getByLabelText("City"), "Pune");
    await userEvent.type(screen.getByLabelText("GSTIN"), "27AAAPZ1234C1Z9");
    await userEvent.click(screen.getByRole("button", { name: "Create company" }));
    expect(await screen.findByText(/This GSTIN is not valid/)).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/organizations")).toBe(false);
  });

  it("asks unverified people to confirm their email before creating a company", async () => {
    fakeApi({
      "GET /auth/session": {
        status: 200,
        body: sessionFor({ org: null, user: { emailVerified: false } }),
      },
    });
    renderApp("/");
    expect(await screen.findByText(/We sent a confirmation link/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send the link again" })).toBeInTheDocument();
  });

  it("shows a clear message for a suspended company", async () => {
    fakeApi({
      "GET /auth/session": {
        status: 200,
        body: sessionFor({ org: { status: "SUSPENDED", permissions: [] } }),
      },
    });
    renderApp("/team");
    expect(await screen.findByRole("heading", { name: "Company suspended" })).toBeInTheDocument();
  });

  it("shows only what the role allows", async () => {
    fakeApi({
      "GET /auth/session": {
        status: 200,
        body: sessionFor({ role: "AGENT", permissions: ["org.view", "team.view"] }),
      },
      "GET /team/members": { status: 200, body: [] },
      "GET /team/invitations": { status: 200, body: [] },
    });
    renderApp("/team");
    expect(await screen.findByRole("heading", { name: "Team", level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send invitation" })).not.toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).queryByText("Audit log")).not.toBeInTheDocument();
    expect(within(nav).getByText("My sessions")).toBeInTheDocument();
  });

  it("shows the support access banner", async () => {
    fakeApi({
      "GET /auth/session": {
        status: 200,
        body: sessionFor({ org: { supportAccessUntil: "2026-12-05T10:45:00.000Z" } }),
      },
      "GET /organization": { status: 200, body: organization },
      "GET /health": healthy,
    });
    renderApp("/");
    expect(
      await screen.findByText(/support can view this company's data until 5 Dec 2026, 4:15 pm/),
    ).toBeInTheDocument();
  });

  it("shows a translated not-found page", async () => {
    fakeApi({ "GET /auth/session": { status: 200, body: sessionFor() } });
    renderApp("/does-not-exist");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });
});
