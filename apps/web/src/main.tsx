import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import { App } from "./App.tsx";
import { initI18n } from "./i18n/index.ts";
import "./index.css";

z.config({ jitless: true });

await initI18n();

document.getElementById("ee-boot-loader")?.remove();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
