import { getAppContext } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { openFile } from "@/lib/hq/files";
import { fileType } from "@/lib/hq/types";

/** Opens an uploaded file. The database decides, as this person, whether they may read the document it belongs to. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const q = new URL(req.url).searchParams, version = q.get("version");
  const uuid = /^[0-9a-f-]{36}$/;
  const ctx = await getAppContext();
  if (!ctx?.permissions.has("hq.view") || !uuid.test(id) || (version && !uuid.test(version))) return new Response("Not found", { status: 404 });
  const [f] = await withUser(ctx.userId, (tx) => version
    ? tx<{ path: string | null; name: string | null }[]>`select content->>'file_path' as path, content->>'file_name' as name from hq_versions where id = ${version} and item_id = ${id}`
    : tx<{ path: string | null; name: string | null }[]>`select file_path as path, file_name as name from hq_items where id = ${id}`);
  if (!f?.path) return new Response("Not found", { status: 404 });
  const name = f.name ?? "file", download = q.has("download");
  const got = await openFile(f.path, download ? name : null).catch((e) => { console.error(e); return null; });
  if (!got) return new Response("That file couldn't be opened. Try again.", { status: 502 });
  const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
  if ("url" in got) return new Response(null, { status: 302, headers: { ...headers, location: got.url } });
  return new Response(new Uint8Array(got.bytes), { headers: { ...headers, "content-type": fileType(name) ?? "application/octet-stream", "content-disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(name)}` } });
}
