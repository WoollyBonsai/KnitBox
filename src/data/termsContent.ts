export interface TermsClause {
  id: string;
  heading: string;
  body: string;
}

export const TERMS_VERSION = "1.0-prod-friday";

export const TERMS_TITLE = "KnitBox - Remote Client End-User License & Survival Agreement";
export const TERMS_SUBTITLE =
  "Legally styled, spiritually GPL-3.0, and battle-tested against 4:59 PM Friday deploys.";

export const TERMS_CLAUSES: TermsClause[] = [
  {
    id: "clause-1",
    heading: "Section 1. Acceptance & Caffeine Dependency",
    body: "By clicking 'I Agree', installing KnitBox, or opening an SSH shell before your morning coffee has compiled, you acknowledge that this software is provided 'AS IS', without warranty of any kind — including any warranty that your staging environment is actually isolated from production.",
  },
  {
    id: "clause-2",
    heading: "Section 2. The Friday 5:00 PM Covenant",
    body: "You solemnly agree not to run unreviewed commands, kernel upgrades, or 'quick nginx tweaks' on production servers after 4:30 PM on a Friday. Should you violate this clause, KnitBox assumes zero liability for lost weekends, Slack pings, or sudden urges to become a goat farmer.",
  },
  {
    id: "clause-3",
    heading: "Section 3. Elevated Privileges & `rm -rf` Accountability",
    body: "KnitBox faithfully transmits every keystroke you type, including `sudo rm -rf / --no-preserve-root` and `DROP TABLE users;` in the wrong terminal tab. Checking the terminal hostname banner twice is strictly cheaper than restoring from last Tuesday's backup (which nobody tested).",
  },
  {
    id: "clause-4",
    heading: "Section 4. Cloudflare Tunnels & The DNS Blame Protocol",
    body: "When a connection fails, you agree to follow the Sacred Troubleshooting Order: (1) check if WARP is toggled, (2) check if the server is actually plugged in, (3) blame DNS anyway — because it is always DNS, even when it isn't.",
  },
  {
    id: "clause-5",
    heading: "Section 5. 'It Worked On My Machine' Exclusion",
    body: "All hosts, snippets, keychain entries, and configs live safely in %APPDATA%\\KnitBox with automatic SQLite pre-migration backups. Consequently, 'the update ate my config' is officially deprecated as an excuse for missing standup.",
  },
  {
    id: "clause-6",
    heading: "Section 6. Actual Binding Open-Source License (GPL-3.0)",
    body: "Memes aside: KnitBox is genuine free and open-source software licensed under the GNU General Public License v3.0 (GPL-3.0). No telemetry, no cloud lock-in, no subscription paywall to use port forwarding. Inspect the code, fork it, break it, and ship cool stuff.",
  },
];
