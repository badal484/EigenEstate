/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/**
 * What the audit looks for on every screen. `pageChecks` runs inside the browser; the rest
 * (console, network, accessibility, permissions) is collected by the spec around it.
 */

export type Category =
  | "crash"
  | "console"
  | "failed-request"
  | "error-state"
  | "raw-text"
  | "layout"
  | "touch-target"
  | "stuck-loading"
  | "empty-list"
  | "dead-button"
  | "emoji-icon"
  | "accessibility"
  | "permission";

export interface Finding {
  category: Category;
  detail: string;
}

/** Runs in the page. Returns problems found in what is on screen right now. */
export function pageChecks(input: { keys: string[]; phone: boolean }): Finding[] {
  const out: Finding[] = [];
  const add = (category: Category, detail: string) => out.push({ category, detail });
  const keys = new Set(input.keys);
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const short = (el: Element) => {
    const tag = el.tagName.toLowerCase();
    const label =
      el.getAttribute("aria-label") ??
      (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
    return `${tag}${label ? ` "${label}"` : ""}`;
  };

  // --- text on screen ---
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const FILE_OR_HOST =
    /\.(com|in|org|net|io|co|dev|app|json|md|png|jpe?g|pdf|csv|txt|html|ts|tsx|xlsx|svg)$/i;
  const seen = new Set<string>();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (
      !parent ||
      !visible(parent) ||
      parent.closest("script,style,code,pre,[data-audit-ignore],[data-placeholder]")
    )
      continue;
    const text = (node.textContent ?? "").trim();
    if (!text) continue;
    if (keys.has(text)) add("raw-text", `translation key shown: ${text}`);
    for (const m of text.matchAll(/\b[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9_]+){2,}\b/g)) {
      if (FILE_OR_HOST.test(m[0]) || text.includes("@") || /^\d/.test(m[0])) continue;
      add("raw-text", `looks like a key: ${m[0]}`);
    }
    for (const bad of ["{{", "}}", "[object Object]", "Invalid Date"]) {
      if (text.includes(bad)) add("raw-text", `"${bad}" in "${text.slice(0, 60)}"`);
    }
    for (const word of ["undefined", "NaN", "null"]) {
      if (new RegExp(`(^|[^A-Za-z])${word}([^A-Za-z]|$)`).test(text) && !seen.has(word + text)) {
        seen.add(word + text);
        add("raw-text", `"${word}" in "${text.slice(0, 60)}"`);
      }
    }
  }
  if (/something went wrong|unexpected application error/i.test(document.body.innerText)) {
    add("crash", "error screen shown");
  }

  // --- buttons, links and icons ---
  const interactive = [
    ...document.querySelectorAll("button, a[href], [role=button], [role=tab], [role=menuitem]"),
  ].filter(visible);
  for (const el of interactive) {
    const name =
      el.getAttribute("aria-label") ||
      el.getAttribute("title") ||
      el.getAttribute("aria-labelledby") ||
      (el.textContent ?? "").trim() ||
      // A <label for=...> names a button or switch for screen readers too.
      [...((el as HTMLButtonElement).labels ?? [])]
        .map((l) => l.textContent ?? "")
        .join(" ")
        .trim() ||
      el.querySelector("img[alt]")?.getAttribute("alt") ||
      el.querySelector("[aria-label]")?.getAttribute("aria-label");
    if (!name) add("raw-text", `${el.tagName.toLowerCase()} without a name`);
    const text = el.textContent ?? "";
    if (/\p{Extended_Pictographic}/u.test(text)) add("emoji-icon", short(el));
    const r = el.getBoundingClientRect();
    if (r.right > window.innerWidth + 1 || r.left < -1) {
      if (!el.closest("[data-scroll-x], .overflow-x-auto, .overflow-auto, .overflow-x-scroll")) {
        add("layout", `off screen: ${short(el)}`);
      }
    }
    if (input.phone && !el.closest("p, li > span, td") && el.tagName !== "A") {
      if (r.height < 40 - 0.5 || r.width < 40 - 0.5) {
        add("touch-target", `${Math.round(r.width)}×${Math.round(r.height)} ${short(el)}`);
      }
    }
  }
  for (const el of document.querySelectorAll("[aria-hidden=true], [role=img]")) {
    if (visible(el) && /\p{Extended_Pictographic}/u.test(el.textContent ?? ""))
      add("emoji-icon", short(el));
  }

  // --- layout ---
  const doc = document.scrollingElement ?? document.documentElement;
  if (doc.scrollWidth > window.innerWidth + 1) {
    add("layout", `page scrolls sideways (${doc.scrollWidth}px wide in ${window.innerWidth}px)`);
  }
  for (const table of document.querySelectorAll("table")) {
    if (!visible(table)) continue;
    const r = table.getBoundingClientRect();
    if (r.width <= window.innerWidth) continue;
    let p: HTMLElement | null = table.parentElement;
    let boxed = false;
    while (p && p !== document.body) {
      const o = getComputedStyle(p).overflowX;
      if (o === "auto" || o === "scroll") {
        boxed = true;
        break;
      }
      p = p.parentElement;
    }
    if (!boxed) add("layout", "table wider than the screen without a scroll box");
  }
  for (const el of document.querySelectorAll("h1,h2,h3,button,label,th,a,span,p")) {
    if (!visible(el) || !(el instanceof HTMLElement) || !el.textContent?.trim()) continue;
    if (el.classList.contains("sr-only")) continue;
    const s = getComputedStyle(el);
    if (s.overflow === "hidden" || s.overflowX === "hidden") {
      if (el.scrollWidth > el.clientWidth + 2 && s.textOverflow !== "ellipsis" && !el.title) {
        add("layout", `cut-off text: ${short(el)}`);
      }
    }
  }
  return out;
}
