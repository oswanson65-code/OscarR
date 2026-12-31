import { createServer } from "node:http";
import { createVerify, generateKeyPairSync } from "node:crypto";

/**
 * Stands in for Google Drive, from Google's published API reference. It checks the signed key, answers folder queries,
 * serves byte ranges, exports Docs and refuses anything that isn't shared, the way Drive does.
 * PUT /control replaces the files: [{ id, name, mimeType, parents, shared, body, size, modifiedTime, md5Checksum }]
 */
export const PEOPLE = "steady-hq@test-project.iam.gserviceaccount.com";
const PDF = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/MediaBox[0 0 300 200]/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj 4 0 obj<</Length 50>>stream\nBT /F1 18 Tf 30 100 Td (Test document) Tj ET      \nendstream endobj 5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>";
export function startDrive(port = 0) {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 }), pem = privateKey.export({ type: "pkcs8", format: "pem" });
  let files = [], calls = [];
  const send = (res, code, body, h = {}) => { const b = Buffer.isBuffer(body) ? body : JSON.stringify(body); res.writeHead(code, { "content-type": "application/json", "content-length": Buffer.byteLength(b), ...h }); res.end(b); };
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, "http://x"), chunks = []; for await (const c of req) chunks.push(c); const text = Buffer.concat(chunks).toString();
    calls.push(`${req.method} ${u.pathname}${u.search}`);
    if (u.pathname === "/control") { if (req.method === "PUT") files = JSON.parse(text); return send(res, 200, { files: files.length, key: { type: "service_account", client_email: PEOPLE, private_key: pem } }); }
    if (u.pathname === "/token") {
      const [h, c, s] = (new URLSearchParams(text).get("assertion") ?? "").split("."), claim = JSON.parse(Buffer.from(c ?? "e30", "base64url").toString());
      const ok = s && createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, s, "base64url") && claim.iss === PEOPLE && claim.scope.endsWith("drive.readonly");
      return ok ? send(res, 200, { access_token: "tok", expires_in: 3600 }) : send(res, 400, { error: "invalid_grant" });
    }
    if (req.headers.authorization !== "Bearer tok") return send(res, 401, {});
    if (req.method !== "GET") return send(res, 405, { error: "read only" });
    const seen = (f) => !!f && (f.shared || (f.parents ?? []).some((p) => seen(files.find((x) => x.id === p))));
    const out = (f) => { const { parents, shared, body, ...m } = f; return { trashed: false, modifiedTime: "2026-12-01T00:00:00.000Z", webViewLink: `https://drive.google.com/file/d/${f.id}/view`, ...m }; };
    if (u.pathname === "/drive/v3/files") {
      const q = u.searchParams.get("q"), p = q.match(/^'([\w-]+)' in parents/)?.[1];
      return send(res, 200, { files: files.filter((f) => seen(f) && (p ? f.parents?.includes(p) : f.shared)).map(out) });
    }
    const [, id, exp] = u.pathname.match(/^\/drive\/v3\/files\/([\w-]+)(\/export)?$/) ?? [], f = files.find((x) => x.id === id);
    if (!seen(f)) return send(res, 404, { error: { message: "File not found" } });
    if (exp) return send(res, 200, Buffer.from(PDF), { "content-type": "application/pdf" });
    if (u.searchParams.get("alt") !== "media") return send(res, 200, out(f));
    const body = Buffer.from(f.body ?? PDF, f.encoding ?? "utf8"), r = req.headers.range?.match(/bytes=(\d+)-(\d*)/);
    if (!r) return send(res, 200, body, { "content-type": f.mimeType });
    const from = +r[1], to = Math.min(r[2] ? +r[2] : Infinity, body.length - 1);
    return send(res, 206, body.subarray(from, to + 1), { "content-type": f.mimeType, "content-range": `bytes ${from}-${to}/${body.length}` });
  });
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${server.address().port}`, set: (f) => { files = f; }, calls, key: JSON.stringify({ type: "service_account", client_email: PEOPLE, private_key: pem }), close: () => new Promise((r) => server.close(r)) })));
}
if (process.argv[1]?.endsWith("drive.mjs")) startDrive(Number(process.env.PORT ?? 4600)).then((d) => console.log(d.url));
