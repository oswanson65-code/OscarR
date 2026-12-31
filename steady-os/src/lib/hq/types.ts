/** Steady HQ's vocabulary. Safe for client components: no queries, no secrets. */
import type { Role } from "@/lib/auth/permissions";

export const KINDS = {
  sop: { label: "Procedure", plural: "Procedures", icon: "ListChecks" },
  policy: { label: "Policy", plural: "Policies", icon: "ShieldCheck" },
  guide: { label: "Guide", plural: "Guides", icon: "BookOpen" },
  script: { label: "Script or template", plural: "Scripts and templates", icon: "MessagesSquare" },
  answer: { label: "Customer question", plural: "Customer questions", icon: "Quote" },
  product: { label: "Product", plural: "Products", icon: "Droplets" },
  file: { label: "File", plural: "Files", icon: "FileText" },
  video: { label: "Video", plural: "Videos", icon: "Play" },
  link: { label: "Link", plural: "Links", icon: "Link" },
  lesson: { label: "Lesson", plural: "Lessons", icon: "GraduationCap" },
  course: { label: "Course", plural: "Courses", icon: "GraduationCap" },
  role: { label: "Role guide", plural: "Role guides", icon: "IdCard" },
  template: { label: "Launch plan", plural: "Launch plans", icon: "MapPin" },
  news: { label: "Announcement", plural: "Announcements", icon: "Megaphone" },
} as const;
export type Kind = keyof typeof KINDS;
export const KIND_IDS = Object.keys(KINDS) as Kind[];

export const DEPTS = {
  company: "Company", sales: "Sales", operations: "Operations", installations: "Installations", marketing: "Marketing",
  hiring: "Hiring", care: "Customer care", locations: "Locations",
} as const;
export type Dept = keyof typeof DEPTS;
export const DEPT_IDS = Object.keys(DEPTS) as Dept[];

export type Status = "draft" | "review" | "approved" | "archived";
export const STATUS: Record<Status, { label: string; tone: "neutral" | "info" | "success" | "warning" }> = {
  draft: { label: "Draft", tone: "neutral" }, review: { label: "Awaiting approval", tone: "warning" },
  approved: { label: "Approved", tone: "success" }, archived: { label: "Archived", tone: "neutral" },
};
export const SOURCES = {
  company: "Steady Water policy", manufacturer: "Manufacturer", public: "Public source", skool: "Skool training", draft: "Written for Steady HQ, not verified",
} as const;
export type SourceKind = keyof typeof SOURCES;
export type Level = "team" | "managers" | "founder";
export const LEVELS: Record<Level, string> = { team: "Employees", managers: "Managers only", founder: "Founder only" };

export type Step = { t: string; how?: string; decide?: string };
export type Quiz = { q: string; o: string[]; a?: number };
/** Everything a kind keeps besides its text. All optional, because a useful document can start as one line. */
export type Data = {
  // procedures
  role?: string; when?: string; resources?: string[]; steps?: Step[]; mistakes?: string[]; exceptions?: string[]; escalate?: string; done?: string[];
  // lessons and courses
  minutes?: number; quiz?: Quiz[]; pass?: number; practical?: boolean; practice?: string; valid_days?: number; required_for?: Role[]; order?: number;
  // customer questions
  concern?: string; say?: string; ask?: string; next?: string; avoid?: string; keywords?: string[];
  // products
  id?: string; category?: string; supplier?: string; model?: string; explain?: string; best?: string; limits?: string[]; specs?: string[]; sizes?: string[];
  install?: string[]; upkeep?: string[]; warranty?: string; issues?: string[];
  // role guides
  for?: Role; reports_to?: string; duties?: string[]; recurring?: string[]; decides?: string[]; measures?: string[];
  /** On files and videos: which products they are about, by product id. On anything still waiting for its file: words that file's name will have. */
  products?: string[]; slot?: string;
  // launch plans
  phases?: { name: string; steps: LaunchStep[] }[];
};
/** What Google Drive says about a file. state: ok, changed since someone last checked it, or missing from Drive. */
export type DriveInfo = { mime: string; name: string; size: number | null; modified: string | null; md5: string | null; path: string[]; folder: string | null; state: "ok" | "changed" | "missing"; link?: boolean };
export type LaunchStep = { id: string; t: string; how?: string; must?: boolean; approve?: boolean; after?: string[]; docs?: string[]; day?: number };

export type LinkRef = { to: string; rel?: "related" | "lesson"; section?: string };
/** What an editor saves. The database function hq_save takes exactly this. */
export type Content = {
  slug?: string; kind: Kind; title: string; summary?: string; body?: string; data?: Data; department?: Dept; tags?: string[]; audience?: Role[];
  level?: Level; shared_with?: string[]; requires_ack?: boolean; owner_id?: string | null; source_kind?: SourceKind; source_url?: string | null;
  file_path?: string | null; file_name?: string | null; file_type?: string | null; file_size?: number | null; file_hash?: string | null; review_days?: number | null; links?: LinkRef[];
};
export type Item = {
  id: string; slug: string; kind: Kind; title: string; summary: string; body: string; data: Data; department: Dept; tags: string[]; audience: Role[]; level: Level;
  status: Status; version: number; requires_ack: boolean; ack_version: number; owner_id: string | null; source_kind: SourceKind; source_url: string | null;
  file_name: string | null; file_type: string | null; file_size: number | null; review_days: number | null; reviewed_at: Date | null; updated_at: Date;
  location_id: string | null; base_id: string | null; created_by: string | null; drive_id: string | null; drive: DriveInfo | null;
};
export type ItemRow = Pick<Item, "id" | "slug" | "kind" | "title" | "summary" | "department" | "status" | "level" | "updated_at" | "reviewed_at" | "review_days" | "location_id"> & { saved: boolean };

export const hrefFor = (i: { kind: string; slug: string }) => (i.kind === "course" ? `/learn/${i.slug}` : `/item/${i.slug}`);
export const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

/** Files people may upload. HTML and SVG stay out, because a browser would run what is inside them. */
export const FILE_TYPES: Record<string, string> = {
  pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", csv: "text/csv", txt: "text/plain",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", heic: "image/heic",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav",
};
export const fileType = (name: string) => FILE_TYPES[name.split(".").pop()?.toLowerCase() ?? ""] ?? null;
/** Supabase's free plan refuses anything larger. */
export const MAX_FILE = 50 * 1024 * 1024;
/** Larger videos play in Google's own player. Sending them through the app would be slow and costly. */
export const PROXY_MAX = 500 * 1024 * 1024;
export const size = (n: number | null) => (!n ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : n < 1024 ** 3 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(1)} GB`);

/** The address to show inside the page for a video or Drive file, or null when it can only be opened. */
export function embed(url: string | null): string | null {
  let u: URL;
  try { u = new URL(url ?? ""); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const h = u.hostname.replace(/^(www|m)\./, ""), id = (s: string | null | undefined) => (s && /^[\w-]{5,80}$/.test(s) ? s : null);
  const parts = u.pathname.split("/").filter(Boolean);
  let v: string | null;
  if (h === "youtu.be") return (v = id(parts[0])) && `https://www.youtube-nocookie.com/embed/${v}`;
  if (h === "youtube.com") return (v = id(u.searchParams.get("v") ?? (["embed", "shorts"].includes(parts[0]) ? parts[1] : null))) && `https://www.youtube-nocookie.com/embed/${v}`;
  if (h === "loom.com") return (v = id(parts[1])) && `https://www.loom.com/embed/${v}`;
  if (h === "vimeo.com") return (v = id(parts[0])) && `https://player.vimeo.com/video/${v}`;
  if (h === "drive.google.com" && parts[0] === "file") return (v = id(parts[2])) && `https://drive.google.com/file/d/${v}/preview`;
  if (h === "docs.google.com" && ["document", "spreadsheets", "presentation"].includes(parts[0])) return (v = id(parts[2])) && `https://docs.google.com/${parts[0]}/d/${v}/preview`;
  return null;
}
export const isDrive = (url: string | null) => /^https:\/\/(drive|docs)\.google\.com\//.test(url ?? "");
/** The file or folder id inside a Google Drive address. */
export function driveRef(url: string | null | undefined): { id: string; folder: boolean } | null {
  if (!isDrive(url ?? null)) return null;
  const m = url!.match(/\/(?:file|document|presentation|spreadsheets|drive(?:\/u\/\d+)?)\/(d|folders)\/([\w-]{15,})/) ?? url!.match(/[?&](id)=([\w-]{15,})/);
  return m ? { id: m[2], folder: m[1] === "folders" } : null;
}
