(function () {
  var theme = "light";
  try {
    var saved = window.localStorage.getItem("recallithm_theme");
    if (saved === "dark" || saved === "light") {
      theme = saved;
    } else if (
      window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
    ) {
      theme = "dark";
    }
  } catch (err) {
    console.warn("[recallithm] theme-init fallback to light:", err);
  }
  document.documentElement.dataset.theme = theme;
})();
