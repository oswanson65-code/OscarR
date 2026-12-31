import Link from "next/link";
import { FileText, Download, ExternalLink } from "lucide-react";
import { Player, Report, Unavailable } from "@/components/hq/player";
import { Button } from "@/components/ui/button";
import { embed, isDrive, PROXY_MAX, size, type Item } from "@/lib/hq/types";

type I = Pick<Item, "id" | "slug" | "title" | "file_name" | "file_type" | "file_size" | "source_url" | "drive_id" | "drive">;
const Frame = ({ src, title, video }: { src: string; title: string; video?: boolean }) => <iframe src={src} title={title} allow="fullscreen; picture-in-picture; autoplay" allowFullScreen loading="lazy" className={`w-full rounded-lg border bg-surface-muted ${video ? "aspect-video" : "h-[70vh]"}`} />;

/** Shows a file, video or link inside the page. When it can't, it says so and offers what still works. */
export function Preview({ i, version, connected, edit }: { i: I; version?: string; connected: boolean; edit: boolean }) {
  const at = `/api/hq/file/${i.id}?${version ? `version=${version}&` : ""}`, g = !version && !i.file_name && connected && i.drive_id ? i.drive : null;
  const name = i.file_name ?? g?.name ?? null, type = i.file_name ? i.file_type ?? "" : g ? (g.mime.startsWith("application/vnd.google-apps.") ? "application/pdf" : g.mime) : "", web = embed(i.source_url), film = /youtube|loom|vimeo/.test(web ?? "") || !!g?.mime.startsWith("video/") || !!i.drive?.mime.startsWith("video/");
  const big = !!g?.mime.startsWith("video/") && (g.size ?? 0) > PROXY_MAX, own = (!!i.file_name || !!g) && !big;
  const fix = edit && <Button asChild size="sm" variant="secondary"><Link href={`/item/${i.slug}/edit`}>Fix the link</Link></Button>;
  if (i.drive?.state === "missing" && !version) return <Unavailable id={i.id} title={i.title} why={edit ? "This was moved, deleted or isn’t shared any more. Employees see that it can’t be opened." : "This can’t be opened right now."}>{fix}</Unavailable>;
  if (big && !g?.link) return <Unavailable id={i.id} title={i.title} why={edit ? `This video is ${size(g!.size)}, too large to play from here. In Drive, share this one file as “Anyone with the link, Viewer”, or upload it to YouTube as unlisted and replace the link.` : "This video isn’t ready to watch here yet."}>{edit && <Button asChild size="sm" variant="secondary"><a href={i.source_url!} target="_blank" rel="noreferrer">Open in Drive</a></Button>}</Unavailable>;
  const shown = own ? (
    type === "application/pdf" ? <><div className="hidden md:block"><Frame src={at} title={i.title} /></div>{/* Phones can't scroll a PDF inside a page, so there it opens in the phone's own viewer. */}<a href={at} target="_blank" rel="noreferrer" className="flex min-h-16 items-center gap-3 rounded-xl border bg-primary-soft px-4 text-[16px] font-medium text-primary md:hidden"><FileText className="size-6" /> Open {name ?? i.title}</a></> : type.startsWith("image/") && type !== "image/heic" ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={at} alt={i.title} className="max-h-[70vh] rounded-lg border" />) : type.startsWith("video/") ? <Player key={i.id} id={i.id} title={i.title} src={at} /> : type.startsWith("audio/") ? <audio src={at} controls className="w-full" /> : null)
    : web ? <Frame src={web} title={i.title} video={film} /> : null;
  const drive = isDrive(i.source_url);
  return (
    <div className="space-y-3">
      {shown}
      <div className="flex flex-wrap items-center gap-2">
        {own && <><Button asChild variant="secondary" className={type === "application/pdf" ? "max-md:hidden" : undefined}><a href={at} target="_blank" rel="noreferrer"><ExternalLink /> Open</a></Button>{!type.startsWith("video/") && <Button asChild variant="secondary"><a href={`${at}download`}><Download /> Download</a></Button>}<span className="text-[13px] text-muted">{[name, size(i.file_size ?? g?.size ?? null)].filter(Boolean).join(", ")}</span></>}
        {i.source_url && (!own || edit) && <Button asChild variant="secondary"><a href={i.source_url} target="_blank" rel="noreferrer"><ExternalLink /> {drive ? "Open in Google Drive" : i.file_name ? "Source" : "Open link"}</a></Button>}
        <Report id={i.id} title={i.title} />
      </div>
      {drive && !own && edit && !g && <p className="text-[13px] text-muted">{connected ? "Steady HQ can’t reach this file in Drive yet, so people need their own access to it. Share its folder with the connection’s email." : "Google Drive isn’t connected, so people need their own access to this file."}</p>}
    </div>
  );
}
