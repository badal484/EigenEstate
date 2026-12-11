import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import { App } from "./App.tsx";
import { initI18n } from "./i18n/index.ts";
import { addressUnderBase } from "./lib/base-path.ts";
import "./index.css";

z.config({ jitless: true });

// A hand-typed address outside the app's base path ("/platform") moves to it ("/app/platform").
const moved = addressUnderBase(
  import.meta.env.BASE_URL,
  window.location.pathname,
  window.location.search + window.location.hash,
);
if (moved) window.location.replace(moved);

await initI18n();

document.getElementById("ee-boot-loader")?.remove();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
