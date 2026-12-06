/* global matchMedia, document */
// Apply the saved theme before first paint (avoids a flash of the wrong theme).
try {
  const saved = localStorage.getItem("eigen.theme");
  const dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.classList.toggle("dark", dark);
} catch {
  // Ignore storage access errors in restricted browser contexts.
}
