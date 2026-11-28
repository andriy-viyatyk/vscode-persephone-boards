// Edit this file to change the behaviour; index.html holds the markup. `boardApi.document` exists only in a file editor.
(async () => {
  const $ = (id) => document.getElementById(id);

  if (!boardApi.has("document")) {
    $("nodoc").hidden = false;
    return;
  }
  $("editor").hidden = false;

  const doc = boardApi.document;
  const box = $("text");
  const info = await doc.info();
  $("file").textContent = info.fileName;
  box.value = await doc.getText();

  let unsent = false;
  let timer;
  box.addEventListener("input", () => {
    unsent = true;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      await doc.setText(box.value);
      unsent = false;
    }, 300);
  });
  $("save").addEventListener("click", () => doc.save());

  doc.onChange((change) => {
    if (change.tooLarge) {
      $("toolarge").hidden = false;
      box.disabled = true;
      return;
    }
    if (!(document.activeElement === box && unsent)) {
      box.value = change.text;
    }
  });
  doc.onDirtyChange((dirty) => { $("dirty").hidden = !dirty; });
})();
