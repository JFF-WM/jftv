// The colours of jff, as the `theme` block of its config has them. Without one, the same are built in.
const Theme = (() => {
  const OWN = {
    dark: { base: "#14171f", surface: "#1c1c23", raised: "#2a2b36", border: "#4a4c5c", text: "#f2f2f7", "text-dim": "#a3a3b2", accent: "#6b9bf5", "on-accent": "#0b1020", success: "#73d98c", warning: "#fac24d", error: "#f07070" },
    light: { base: "#e9eaf0", surface: "#fafafc", raised: "#e1e3eb", border: "#8a8d9e", text: "#1c1c23", "text-dim": "#5a5b6b", accent: "#2857bd", "on-accent": "#ffffff", success: "#1a6b35", warning: "#855700", error: "#b52828" },
  };
  let pc = Store.read("theme", null);

  function draw() {
    const wish = Settings.get("theme");
    const mode = wish === "pc" ? (pc && pc.mode === "light" ? "light" : "dark") : wish;
    const given = (pc && pc[mode]) || {};
    for (const [name, own] of Object.entries(OWN[mode])) {
      const colour = /^#[0-9a-f]{6}$/i.test(given[name] || "") ? given[name] : own;
      document.documentElement.style.setProperty(`--${name}`, colour);
      // the same as numbers, for what is half transparent
      const parts = [1, 3, 5].map((n) => parseInt(colour.slice(n, n + 2), 16)).join(", ");
      document.documentElement.style.setProperty(`--${name}-rgb`, parts);
    }
  }

  return {
    draw,
    take(theme) {
      pc = theme;
      Store.write("theme", theme);
      draw();
    },
  };
})();
