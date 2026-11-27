// `npm run dev:call -- '<json input>'`: invoke the `persephone_call` tool in the running dev instance through
// the extension-host inspector (port 9334) and the Development-mode hook `globalThis.__persephoneInvokeTool`.
// Mutating calls show VS Code's modal confirmation in the dev window; answer it there (or via the CDP MCP).
const INSPECT_PORT = 9334;

async function main() {
  const raw = process.argv[2] ?? '{}';
  let input;
  try {
    input = JSON.parse(raw);
  } catch (error) {
    console.error(`Input is not JSON: ${error.message}`);
    process.exit(2);
  }
  const targets = await (await fetch(`http://127.0.0.1:${INSPECT_PORT}/json/list`)).json();
  const target = targets.find((entry) => entry.webSocketDebuggerUrl);
  if (!target) {
    console.error('No extension-host inspector target; is the dev instance running (npm run dev:start)?');
    process.exit(1);
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  const expression = `(async () => {
    const hook = globalThis.__persephoneInvokeTool;
    if (typeof hook !== 'function') { return { error: 'hook missing: extension not in Development mode or not activated' }; }
    try { return { parts: await hook(${JSON.stringify(input)}) }; } catch (e) { return { error: String(e && e.message || e) }; }
  })()`;
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  const reply = await new Promise((resolve) => {
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id === 1) {
        resolve(message);
      }
    });
  });
  socket.close();
  const value = reply.result?.result?.value;
  if (!value || value.error) {
    console.error(value?.error ?? JSON.stringify(reply));
    process.exit(1);
  }
  console.log(value.parts.join('\n---\n'));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
