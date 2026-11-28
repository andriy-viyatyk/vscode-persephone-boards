// Edit this file to change the behaviour; index.html holds the markup.
(async () => {
  const $ = (id) => document.getElementById(id);

  if (boardApi.has("theme")) {
    boardApi.theme.onChange((kind) => { $("theme").textContent = kind; });
  } else {
    $("theme").textContent = "unavailable";
  }

  if (!boardApi.has("state")) {
    $("missing").hidden = false;
    $("counter").hidden = true;
    return;
  }

  const state = boardApi.state;
  let count = (await state.get("count")) ?? 0;
  const show = () => { $("count").textContent = String(count); };
  show();
  $("inc").addEventListener("click", async () => {
    count += 1;
    show();
    await state.set("count", count);
  });
  $("reset").addEventListener("click", async () => {
    count = 0;
    show();
    await state.delete("count");
  });
})();
