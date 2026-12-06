import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.tsx";
import { googleNavigation } from "../components/auth/GoogleSignIn.tsx";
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

  it("logs in with Google: the button leaves for the API's Google start page", async () => {
    const go = vi.spyOn(googleNavigation, "go").mockImplementation(() => undefined);
    fakeApi({ "GET /auth/session": unauthenticated });
    renderApp("/login?next=%2Fteam");
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Continue with Google" }));
    expect(go).toHaveBeenCalledWith("/api/v1/auth/google/start?intent=login&next=%2Fteam");
    go.mockRestore();
  });

  it("Try the demo signs in with one click when the API offers it, and is hidden otherwise", async () => {
    let signedIn = false;
    const calls = fakeApi({
      "GET /auth/session": () => (signedIn ? { status: 200, body: sessionFor() } : unauthenticated),
      "GET /auth/providers": { status: 200, body: { google: true, fake: false, demo: true } },
      "GET /auth/csrf": { status: 200, body: { csrfToken: "csrf-test-token" } },
      "POST /auth/demo-login": () => {
        signedIn = true;
        return { status: 200, body: { status: "SIGNED_IN" } };
      },
      "GET /organization": { status: 200, body: organization },
      "GET /health": healthy,
    });
    renderApp("/login");
    await userEvent.click(await screen.findByRole("button", { name: "Try the demo" }));
    expect(await screen.findByRole("heading", { name: "Welcome, Asha Owner" })).toBeInTheDocument();
    const demo = calls.find((c) => c.method === "POST" && c.path === "/auth/demo-login")!;
    expect(demo.headers.get("x-csrf-token")).toBe("csrf-test-token");
  });

  it("has no demo button unless the API switches it on", async () => {
    fakeApi({
      "GET /auth/session": unauthenticated,
      "GET /auth/providers": { status: 200, body: { google: true, fake: false, demo: false } },
    });
    renderApp("/login");
    expect(await screen.findByRole("button", { name: "Continue with Google" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try the demo" })).not.toBeInTheDocument();
  });

  it("explains why the last Google sign-in did not finish", async () => {
    fakeApi({ "GET /auth/session": unauthenticated });
    renderApp("/signup?error=NO_ACCOUNT");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "There is no account for this Google account yet.",
    );
  });

  it("sign-up needs the terms before going to Google, and sends the tick along", async () => {
    const go = vi.spyOn(googleNavigation, "go").mockImplementation(() => undefined);
    fakeApi({ "GET /auth/session": unauthenticated });
    renderApp("/signup");
    const button = await screen.findByRole("button", { name: "Sign up with Google" });
    await userEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("Please accept the Terms");
    expect(go).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(button);
    const url = new URL(go.mock.calls[0]![0], "http://web");
    expect(url.pathname).toBe("/api/v1/auth/google/start");
    expect(url.searchParams.get("intent")).toBe("signup");
    expect(url.searchParams.get("terms")).toBe("accepted");
    go.mockRestore();
  });

  it("the screens are always in English, even for a Hindi browser or a Hindi profile", async () => {
    localStorage.setItem("i18nextLng", "hi");
    localStorage.setItem("eigen.language", "hi");
    fakeApi({ "GET /auth/session": unauthenticated });
    renderApp("/login");
    expect(await screen.findByRole("heading", { name: "Log in" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Language")).not.toBeInTheDocument();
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
