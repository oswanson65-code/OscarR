// Old webhook path, kept for any subscription still pointing here. New apps use /api/webhooks/crm
// (the GoHighLevel developer portal rejects URLs that contain "ghl").
export { POST } from "@/app/api/webhooks/crm/route";
