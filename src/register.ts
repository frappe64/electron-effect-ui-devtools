import { app, type Protocol } from "electron";

type Handler = Parameters<Protocol["handle"]>[1];

const name = "ELECTRON_EFFECT_UI_DEVTOOLS";

/** Lets a page with this policy connect to `address` too, and changes nothing else in it. */
const allow = (policy: string, address: string): string =>
  policy
    .split(",")
    .map((one) => {
      const rules = one.split(";").flatMap((rule) => rule.trim() || []);
      const at = rules.findIndex((rule) => /^connect-src(\s|$)/i.test(rule));
      const rule = rules[at] ?? rules.find((other) => /^default-src(\s|$)/i.test(other));
      // No rule about connections: they are all allowed.
      if (rule === undefined) return one;
      const sources = rule
        .split(/\s+/)
        .slice(1)
        .filter((source) => !/^'none'$/i.test(source));
      const next = ["connect-src", ...sources, address].join(" ");
      return (at < 0 ? [...rules, next] : rules.with(at, next)).join("; ");
    })
    .join(", ");

/** The same for the policies in the page's own `<meta>` tags. */
const allowInMeta = (html: string, address: string): string =>
  html.replace(/<meta\b[^>]*>/gi, (tag) =>
    /\bhttp-equiv\s*=\s*["']?content-security-policy\b/i.test(tag)
      ? tag.replace(
          /(\bcontent\s*=\s*")([^"]*)/i,
          (_, start: string, policy: string) => start + allow(policy, address),
        )
      : tag,
  );

const isPage = ({ headers }: Response) => headers.get("content-type")?.startsWith("text/html");

/** Answers for the folder `page` from Vite, and for everything else from the app as before. */
const withVite =
  (handler: Handler, page: string, vite: string): Handler =>
  async (request) => {
    if (request.method !== "GET" || !request.url.startsWith(page)) return handler(request);
    const { pathname, search } = new URL(request.url);
    const ask = (path: string) => fetch(vite + path, { headers: request.headers });

    let answer = await ask(pathname + search);
    if (answer.status !== 404 && !isPage(answer)) return answer;
    const own = await handler(request);
    if (answer.status === 404) {
      // A file that only the app has, or nobody.
      if (!own.ok || !isPage(own) || pathname.endsWith(".html")) return own;
      // An address of the page's router: the app answers it with its page.
      answer = await ask(new URL(page).pathname);
      if (!answer.ok) return own;
    }
    await own.body?.cancel();

    // The page keeps the headers the app gives it, its policy among them.
    const headers = new Headers(own.headers);
    for (const header of ["content-encoding", "content-length", "etag", "last-modified"])
      headers.delete(header);
    headers.set("content-type", "text/html; charset=utf-8");
    headers.set("cache-control", "no-store");
    const socket = vite.replace("http", "ws");
    for (const header of ["content-security-policy", "content-security-policy-report-only"]) {
      const policy = headers.get(header);
      if (policy !== null) headers.set(header, allow(policy, socket));
    }
    return new Response(allowInMeta(await answer.text(), socket), {
      status: answer.status,
      headers,
    });
  };

if (app.isPackaged) throw new Error("electron-effect-ui-devtools is for development only.");

// The app gets the arguments and the environment it would have without this file.
process.argv.splice(1, 2);
const settings = process.env[name];
delete process.env[name];

if (settings !== undefined) {
  const { page, vite }: { page: string; vite: string } = JSON.parse(settings);
  // Every session has a protocol of its own, and the default one is no exception.
  app.on("session-created", ({ protocol }) => {
    const handle = protocol.handle.bind(protocol);
    protocol.handle = (scheme, handler) =>
      handle(scheme, page.startsWith(`${scheme}:`) ? withVite(handler, page, vite) : handler);
  });
}
