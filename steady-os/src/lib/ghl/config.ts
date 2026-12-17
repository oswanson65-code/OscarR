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
  // An agency install returns a Company token; these let it list the installed sub-account and mint its Location token.
  "oauth.readonly",
  "oauth.write",
] as const;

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
