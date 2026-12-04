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
