// Applies the saved theme before first paint (kept external for the CSP).
(function () {
  var saved = null;
  try { saved = localStorage.getItem("pi-viewer-theme"); } catch (e) {}
  var dark = saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
})();
