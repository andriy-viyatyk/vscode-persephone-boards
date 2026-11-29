# Network

A board without `network` has no network access at all. With the permission, the extension host makes the requests, so
there is no CORS. **Grant `network` only to boards you trust.**

```json
"permissions": { "network": "internet" }
```

| Mode | `img-src`, `media-src`, `font-src` | Page `fetch`, XHR, WebSocket | Addresses for `persephone.fetch` |
|---|---|---|---|
| none | board only | blocked | refused |
| `"internet"` | board only (`data:`, `blob:`) | blocked | public only; loopback, private, link-local and similar addresses are refused |
| `"full"` | board only | blocked | any |

The page's own `fetch` is blocked by the Content-Security-Policy in both hosts, and remote images, scripts, styles and fonts do
not load. Read remote data with `persephone.fetch` and show a remote image through a `blob:` URL:

```js
const response = await persephone.fetch('https://api.github.com/repos/microsoft/vscode', { headers: { accept: 'application/json' }, timeout: 15000 });
const data = await response.json();                                   // a real Response: ok, status, headers.get(), json(), text(), blob()
const avatar = URL.createObjectURL(await (await persephone.fetch(data.owner.avatar_url)).blob());
```

- **Errors.** A refused address or a missing grant is a plain `Error` whose message starts `permission-denied: "network"`; a
  timeout or connection failure is a plain `Error` too. Aborting the `signal` rejects with an `AbortError`.
- **Limits.** Methods `GET HEAD POST PUT PATCH DELETE OPTIONS`; request body up to 1 MiB, response up to 16 MiB; `timeout` 30 s by
  default and 120 s at most (spans all redirects); `maxRedirects` up to 5; 6 requests in flight per board. Only `http:` and
  `https:`; no credentials in the URL. The headers `host`, `content-length`, `cookie`, `origin`, `accept-encoding` and `sec-*` are
  refused; `Authorization` and custom headers pass, and `Authorization` is dropped on a redirect to another origin. `set-cookie`
  is never visible. The default `User-Agent` is `PersephoneBoards/<version>`. `tor`, `proxy` and `rejectUnauthorized: false` are
  rejected with a `TypeError`.
- **Log.** The "Persephone Boards" output channel shows host and path of each request, never the query or header values.

Stated limits:

- Proxy settings (VS Code's and the system's) are not used yet. Behind a corporate proxy `persephone.fetch` fails with a
  connection error that mentions the proxy.
- A name that your hosts file or VPN maps to a private address is refused under `"internet"`; use `"full"` for it.
- IPv6 transition forms are refused conservatively, so a NAT64-only network fails under `"internet"`.

A complete example: `samples/workspace/.boards/network-board/` (public GitHub repository data, an avatar through a `blob:` URL,
an optional token kept with `persephone.var`, and a probe that shows what the permission allows).

---

[Back to the README](../README.md)
