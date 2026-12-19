export interface TermsClause {
  id: string;
  heading: string;
  body: string;
}

/**
 * Swap the copy below with your custom fun Terms & Conditions text anytime!
 * Bump TERMS_VERSION to re-prompt users once on next launch.
 */
export const TERMS_VERSION = "0.1-fun-draft";

export const TERMS_TITLE = "KnitBox Terms & Conditions (Placeholder Edition)";
export const TERMS_SUBTITLE =
  "Licensed under GPL-3.0, powered by Rust, and awaiting your official fun legal lore.";

export const TERMS_CLAUSES: TermsClause[] = [
  {
    id: "section-1",
    heading: "1. Draft Notice",
    body: "This is the placeholder Terms & Conditions screen for KnitBox. Tell me the exact jokes, rules, and house covenants you want in here and I'll drop them straight into src/data/termsContent.ts.",
  },
  {
    id: "section-2",
    heading: "2. Actual License",
    body: "Underneath the fun stuff, KnitBox is genuinely open-source software licensed under the GNU General Public License v3.0 (GPL-3.0). You're free to inspect, modify, and share it under those terms.",
  },
  {
    id: "section-3",
    heading: "3. Local-First Promise",
    body: "Your hosts, keys, tunnels, and settings live locally on your machine (%APPDATA%\\KnitBox) with automatic pre-migration backups so updates never eat your config.",
  },
  {
    id: "section-4",
    heading: "4. Responsible Remote Access",
    body: "Only connect to machines and tunnels you actually own or have permission to access. With great SSH power comes great `rm -rf` responsibility.",
  },
];
