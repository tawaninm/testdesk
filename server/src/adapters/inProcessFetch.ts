import { IncomingMessage, ServerResponse, type RequestListener } from "node:http";
import type { Socket } from "node:net";
import { Duplex } from "node:stream";
import type { FetchFn } from "../../../mcp/src/api.ts";

/**
 * A fetch that hands the request to the app itself: no second function call on Vercel and no address that a caller
 * could bend. It reaches the project API only, and the app applies the same middleware as to a request from outside.
 */
export function createInProcessFetch(dispatch: RequestListener): FetchFn {
  return (address, init) =>
    new Promise<Response>((resolve, reject) => {
      const { pathname, search } = new URL(address); // resolves ".." before the check
      if (!/^\/api\/projects(\/|$)/.test(pathname)) throw new Error("Only the project API is reachable from here");
      const { signal } = init;
      signal?.throwIfAborted();

      // Express reads req.ip from the socket, and a response finishes only when a socket took it
      const socket = Object.assign(new Duplex({ read() {}, write: (_chunk, _encoding, done) => done() }), { remoteAddress: "127.0.0.1" });
      const req = new IncomingMessage(socket as unknown as Socket);
      req.method = init.method ?? "GET";
      req.url = pathname + search;
      req.headers = Object.fromEntries(new Headers(init.headers));
      if (typeof init.body === "string") {
        req.headers["content-length"] = String(Buffer.byteLength(init.body));
        req.push(init.body);
      }
      req.push(null);
      req.complete = true; // otherwise reading to the end counts as a broken connection

      const res = new ServerResponse(req);
      const chunks: Buffer[] = [];
      const { write, end } = res;
      const keep = (args: unknown[]) => {
        const [chunk, encoding] = args;
        if (typeof chunk === "string") chunks.push(Buffer.from(chunk, typeof encoding === "string" ? (encoding as BufferEncoding) : "utf8"));
        else if (chunk instanceof Uint8Array) chunks.push(Buffer.from(chunk));
      };
      res.write = ((...args: Parameters<typeof write>) => (keep(args), write.apply(res, args))) as typeof write;
      res.end = ((...args: Parameters<typeof end>) => (keep(args), end.apply(res, args))) as typeof end;
      res.assignSocket(socket as unknown as Socket);

      // Whichever comes first settles the promise, the others then do nothing
      res.on("finish", () => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(res.getHeaders())) {
          for (const item of [value].flat()) headers.append(name, String(item));
        }
        const noBody = res.statusCode === 204 || res.statusCode === 304;
        resolve(new Response(noBody ? null : Buffer.concat(chunks), { status: res.statusCode, headers }));
      });
      res.on("error", reject);
      res.on("close", () => reject(new Error("The response was closed before it was complete")));
      signal?.addEventListener("abort", () => {
        reject(signal.reason as Error);
        res.destroy();
      }, { once: true });
      dispatch(req, res);
    });
}
