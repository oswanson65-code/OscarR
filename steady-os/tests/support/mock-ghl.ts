import { createServer, type IncomingMessage, type Server } from "node:http";

export type MockReq = { method: string; path: string; auth: string | null; body: string };
type Handler = (req: MockReq) => { status: number; body?: unknown; headers?: Record<string, string> } | undefined;

/** A tiny programmable stand-in for services.leadconnectorhq.com. Each test pushes handlers; requests are recorded. */
export class MockGhl {
  requests: MockReq[] = [];
  private queue: Handler[] = [];
  private fallback: Handler = () => ({ status: 404, body: { message: "not mocked" } });
  private server?: Server;

  start() {
    return new Promise<void>((resolve) => {
      this.server = createServer(async (req: IncomingMessage, res) => {
        let body = "";
        for await (const c of req) body += c;
        const r: MockReq = { method: req.method!, path: req.url!, auth: (req.headers.authorization as string) ?? null, body };
        this.requests.push(r);
        let out: ReturnType<Handler>;
        for (let i = 0; i < this.queue.length; i++) {
          out = this.queue[i](r);
          if (out) { this.queue.splice(i, 1); break; }
        }
        out ??= this.fallback(r)!;
        res.writeHead(out.status, { "content-type": "application/json", ...(out.headers ?? {}) });
        res.end(out.body === undefined ? "" : JSON.stringify(out.body));
      }).listen(4599, "127.0.0.1", () => resolve());
    });
  }
  stop() {
    return new Promise<void>((r) => this.server?.close(() => r()));
  }
  /** One-shot handler, consumed by the first matching request. */
  once(h: Handler) { this.queue.push(h); }
  /** Default handler for anything not matched by a one-shot. */
  otherwise(h: Handler) { this.fallback = h; }
  reset() { this.requests = []; this.queue = []; this.fallback = () => ({ status: 404, body: { message: "not mocked" } }); }
}
