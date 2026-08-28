// Shared SQL fragment for a human-readable contact display name.
// Plain COALESCE(company_name || ' - ' || first_name, ...) breaks in SQLite because
// `||` propagates NULL, so an individual contact (no company_name) always came out
// NULL. Concatenating COALESCE'd parts avoids that.
const CONTACT_NAME_SQL = `TRIM(COALESCE(contacts.company_name, '') || ' ' || COALESCE(contacts.first_name, '') || ' ' || COALESCE(contacts.last_name, ''))`;

module.exports = { CONTACT_NAME_SQL };
