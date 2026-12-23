/** What the owner can be texted about. Client-safe. */
export const ALERTS = { new_lead: "A new lead comes in", booking: "Someone books or cancels a water test", missed_call: "A call is missed", text: "A customer texts" } as const;
export type AlertKind = keyof typeof ALERTS;
export const ALERT_KINDS = Object.keys(ALERTS) as AlertKind[];
