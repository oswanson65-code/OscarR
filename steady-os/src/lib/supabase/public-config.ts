/** Supabase URL and publishable (anon) key, under either our names or the Vercel integration's. Safe for the proxy. */
export function supabasePublicConfig(): { url: string; key: string } | null {
  const p = process.env;
  const url = p.NEXT_PUBLIC_SUPABASE_URL || p.SUPABASE_URL;
  const key = p.NEXT_PUBLIC_SUPABASE_ANON_KEY || p.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || p.SUPABASE_PUBLISHABLE_KEY;
  return url && key ? { url, key } : null;
}
