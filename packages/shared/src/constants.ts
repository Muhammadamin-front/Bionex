/** Plain constants shared by browser and server. No Zod here, so importing them is free. */

/**
 * Sent as the name by a page that asks only for the number (the workers.dev A/B page, owner 2026-12-03:
 * «ism emas faqat nomer so'ralsin»). The order schema still wants a name; this one also marks the page's
 * orders in Telegram and the sheet, and the Worker never hashes it into Meta's match data as a person's name.
 */
export const NO_NAME = 'Исм сўралмади';

/** Name of the hidden honeypot field. Real users never see or fill it. */
export const HONEYPOT_FIELD = 'contactFax';

/** Turnstile `action` — the server rejects tokens issued for any other action. */
export const TURNSTILE_ACTION = 'lead-submit';
