import { words, type Company } from "@/lib/company/profile";

/** The words next to the text message box on the booking page. Saved with each answer, so there is proof of what was agreed to. */
export const textConsent = (c: Company) => `Text me about my visit and my ${words(c).work}questions. Message and data rates may apply, and message frequency varies. Reply STOP to opt out or HELP for help. Saying yes is not required to book or buy.`;
/** The same question on the website form and chat button. */
export const ASK_CONSENT = "Text me back about my question. Message and data rates may apply, and message frequency varies. Reply STOP to opt out or HELP for help. Saying yes is not required to buy.";
