/* global matchMedia, document */
// Apply the saved theme before first paint (light by default; avoids a flash of the wrong theme).
try {
  const saved = localStorage.getItem("eigen.theme");
  const dark =
    saved === "dark" || (saved === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.classList.toggle("dark", dark);
} catch {
  // Ignore storage access errors in restricted browser contexts.
}
