// Apply the palette before the first paint, independently of result loading.
(() => {
  const key = "dya-studio-theme";
  const themes = ["light", "dark", "pop", "neutral"];
  let theme = matchMedia("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";
  try {
    const stored = localStorage.getItem(key);
    if (themes.includes(stored)) theme = stored;
  } catch {
    // Browsers may disable storage.
  }
  document.documentElement.classList.add(theme);
  document.addEventListener("DOMContentLoaded", () => {
    const picker = document.getElementById("theme");
    for (const name of themes)
      picker.add(new Option(name[0].toUpperCase() + name.slice(1), name));
    picker.value = theme;
    const updateTitle = () => {
      picker.title = "テーマ · " + picker.selectedOptions[0].text;
    };
    updateTitle();
    picker.addEventListener("change", () => {
      document.documentElement.classList.replace(theme, picker.value);
      theme = picker.value;
      updateTitle();
      try {
        localStorage.setItem(key, theme);
      } catch {
        // Keep the selected palette for this page.
      }
    });
  });
})();
