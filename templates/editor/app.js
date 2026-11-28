// Edit this file to change the behaviour; index.html holds the markup.
// `persephone.host` exists only in a file editor (editorKind "content-host"); getContent() rejects on a plain tab.
(async () => {
  const $ = (id) => document.getElementById(id);

  const box = $("text");
  let content;
  try {
    content = await persephone.host.getContent();
  } catch {
    $("nodoc").hidden = false;
    return;
  }
  $("editor").hidden = false;

  const filePath = await persephone.getFilePath();
  if (filePath) {
    $("file").textContent = filePath.split(/[\\/]/).pop();
  }
  box.value = content;

  let unsent = false;
  let timer;
  box.addEventListener("input", () => {
    unsent = true;
    clearTimeout(timer);
    timer = setTimeout(() => {
      persephone.host.setContent(box.value);
      unsent = false;
    }, 300);
  });
  $("save").addEventListener("click", () => persephone.host.save());

  // Not called for this board's own writes, so a change here comes from the host (undo, another editor, a file change).
  persephone.host.onContentChange((next) => {
    if (!(document.activeElement === box && unsent)) {
      box.value = next;
    }
  });
})();
