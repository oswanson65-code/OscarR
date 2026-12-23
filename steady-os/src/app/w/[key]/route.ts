import { env } from "@/lib/env";
import { askPage } from "@/lib/own/leads";

const js = (body: string, maxAge: number) => new Response(body, { headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": `public, max-age=${maxAge}`, "X-Content-Type-Options": "nosniff" } });

/** The one line a website needs: draws a button in the corner that opens the question form. Answers with nothing while switched off. */
export async function GET(_: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const p = await askPage(key);
  if (!p) return js("/* switched off */", 60);
  const color = /^#[0-9a-f]{6}$/i.test(p.brand?.primaryColor ?? "") ? p.brand!.primaryColor : "#0b5cab";
  const c = JSON.stringify({ src: `${env().APP_URL.replace(/\/$/, "")}/ask/${key}`, title: p.title, color }).replace(/</g, "\\u003c");
  return js(`(function(c){if(window.__steadyAsk)return;window.__steadyAsk=1;function start(){
var b=document.createElement("button"),f=null;b.type="button";b.setAttribute("aria-expanded","false");b.textContent=c.title;
b.style.cssText="position:fixed;right:16px;bottom:16px;z-index:2147483000;max-width:calc(100vw - 32px);padding:14px 20px;border:0;border-radius:999px;background:"+c.color+";color:#fff;font:600 15px/1.2 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25);cursor:pointer";
function show(on){if(on&&!f){f=document.createElement("iframe");f.title=c.title;f.src=c.src+"?u="+encodeURIComponent(location.href.slice(0,1500))+"&r="+encodeURIComponent(document.referrer.slice(0,500));
f.style.cssText="position:fixed;right:16px;bottom:76px;z-index:2147483000;width:min(380px,calc(100vw - 32px));height:min(600px,calc(100vh - 100px));border:0;border-radius:16px;background:#fff;box-shadow:0 12px 48px rgba(0,0,0,.3)";document.body.appendChild(f)}
if(f)f.style.display=on?"block":"none";b.textContent=on?"Close":c.title;b.setAttribute("aria-expanded",String(on))}
b.onclick=function(){show(b.getAttribute("aria-expanded")!=="true")};document.addEventListener("keydown",function(e){if(e.key==="Escape")show(false)});document.body.appendChild(b)}
document.body?start():document.addEventListener("DOMContentLoaded",start)})(${c});`, 300);
}
