// Old callback path, kept so installs started before the rename still complete.
// The GoHighLevel developer portal rejects redirect URLs that contain "ghl", so new installs use /api/integrations/crm/callback.
export { GET } from "@/app/api/integrations/crm/callback/route";
