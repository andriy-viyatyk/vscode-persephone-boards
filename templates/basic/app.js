// Edit this file to change the behaviour; index.html holds the markup.
(async () => {
  const $ = (id) => document.getElementById(id);

  persephone.onThemeChange((theme) => { $("theme").textContent = theme.isDark ? "dark" : "light"; });

  const storage = persephone.storage;
  let count = (await storage.get("count")) ?? 0;
  const show = () => { $("count").textContent = String(count); };
  show();
  $("inc").addEventListener("click", async () => {
    count += 1;
    show();
    await storage.set("count", count);
  });
  $("reset").addEventListener("click", async () => {
    count = 0;
    show();
    await storage.delete("count");
  });
})();
