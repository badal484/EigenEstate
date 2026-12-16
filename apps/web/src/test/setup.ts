import "@testing-library/jest-dom/vitest";
import { afterEach, beforeAll } from "vitest";
import { i18n, initI18n } from "../i18n/index.ts";

const isBrowserLike = typeof window !== "undefined";

beforeAll(async () => {
  await initI18n({ lng: "en" });
});

afterEach(async () => {
  if (isBrowserLike) {
    const { cleanup } = await import("@testing-library/react");
    cleanup();
    localStorage.clear();
  }
  await i18n.changeLanguage("en");
});

// jsdom has no matchMedia.
if (isBrowserLike && !window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// React Router builds a Request with the page's AbortSignal. Under jsdom that signal is jsdom's,
// and Node's own Request (Node 24) refuses any signal but its own ("Expected signal to be an
// instance of AbortSignal"). Tests never cancel a navigation, so the signal is left out here.
if (isBrowserLike && typeof globalThis.Request === "function") {
  const NodeRequest = globalThis.Request;
  class TestRequest extends NodeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      if (init?.signal) {
        const { signal: _signal, ...rest } = init;
        super(input, rest);
      } else {
        super(input, init);
      }
    }
  }
  globalThis.Request = TestRequest as typeof Request;
}
