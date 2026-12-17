/** GoHighLevel API constants, from https://marketplace.gohighlevel.com/docs (checked 2026-12-17). */
export const GHL_API_VERSION = "2021-07-28";

/** OAuth scopes requested by the Steady OS marketplace app. Configure the same list in the app's Auth settings. */
export const GHL_SCOPES = [
  "contacts.readonly",
  "contacts.write",
  "opportunities.readonly",
  "opportunities.write",
  "calendars.readonly",
  "calendars/events.readonly",
  "calendars/events.write",
  "conversations.readonly",
  "conversations.write",
  "conversations/message.readonly",
  "conversations/message.write",
  "users.readonly",
  "locations.readonly",
  // Read the workflow list so Steady OS can map workflows to playbooks. Adding contacts to a workflow uses contacts.write.
  // Add this scope to the app in the developer portal BEFORE reconnecting, or the install fails.
  "workflows.readonly",
] as const;
// Not requested: oauth.readonly / oauth.write. The developer portal doesn't offer them for sub-account apps, and asking
// for them makes the install fail. An agency install's Company token can mint the sub-account token without them
// (verified 2026-12-17).

/**
 * Ed25519 webhook signing keys published in the HighLevel webhook guide.
 * GoHighLevel signs with the "current" key until 2026-12-21 07:30 UTC and only with the "next" key after.
 * Both are accepted so deliveries keep verifying across the rotation. Override with GHL_WEBHOOK_PUBLIC_KEYS
 * (PEM blocks separated by "||") if HighLevel publishes new keys.
 */
export const GHL_WEBHOOK_KEYS_DEFAULT = [
  "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAzhX2Zu2n99HuGVhwjXS13e9gkypdaI/p6YN8XLpFLOY=\n-----END PUBLIC KEY-----",
  "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAi2HR1srL4o18O8BRa7gVJY7G7bupbN3H9AwJrHCDiOg=\n-----END PUBLIC KEY-----",
];
