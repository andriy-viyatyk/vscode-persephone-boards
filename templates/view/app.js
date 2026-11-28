// Edit this file to change the behaviour; index.html holds the markup. The list is saved as one JSON text under "items".
(async () => {
  const $ = (id) => document.getElementById(id);

  if (!boardApi.has("state")) {
    $("missing").hidden = false;
    $("app").hidden = true;
    return;
  }

  const state = boardApi.state;
  let items = [];
  try {
    items = JSON.parse((await state.get("items")) ?? "[]");
  } catch {
    items = [];
  }
  const save = () => state.set("items", JSON.stringify(items));

  const render = () => {
    const list = $("items");
    list.textContent = "";
    items.forEach((item, index) => {
      const row = document.createElement("li");
      row.className = item.done ? "done" : "";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = item.done;
      box.setAttribute("aria-label", "Done: " + item.text);
      box.addEventListener("change", () => { item.done = box.checked; render(); save(); });
      const text = document.createElement("span");
      text.textContent = item.text;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", "Remove: " + item.text);
      remove.addEventListener("click", () => { items.splice(index, 1); render(); save(); });
      row.append(box, text, remove);
      list.append(row);
    });
  };

  $("form").addEventListener("submit", (event) => {
    event.preventDefault();
    const field = $("entry");
    const text = field.value.trim();
    if (text !== "") {
      items.push({ text, done: false });
      field.value = "";
      render();
      save();
    }
  });
  render();
})();
