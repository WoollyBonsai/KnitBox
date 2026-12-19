import { useState } from "react";
import { CheckCircle2, ScrollText, Sparkles } from "lucide-react";
import {
  TERMS_CLAUSES,
  TERMS_SUBTITLE,
  TERMS_TITLE,
  TERMS_VERSION,
} from "../data/termsContent";
import { ProgressButton } from "./motion/primitives";

interface TermsViewProps {
  acceptedVersion: string | null;
  onAccept: () => Promise<void>;
  asModal?: boolean;
}

export function TermsView({ acceptedVersion, onAccept, asModal }: TermsViewProps) {
  const accepted = acceptedVersion === TERMS_VERSION;
  const [btnState, setBtnState] = useState<"idle" | "loading" | "done">("idle");

  const handleAccept = async () => {
    setBtnState("loading");
    await onAccept();
    setBtnState("done");
  };

  const card = (
    <div className="mx-auto w-full max-w-xl rounded-2xl border border-[var(--t-border)] bg-[var(--t-surface)] p-6 shadow-xl">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--t-accent-soft)] text-[var(--t-accent)]">
          <ScrollText className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-base font-semibold text-[var(--t-text)]">
            {TERMS_TITLE}
          </h1>
          <p className="mt-0.5 text-xs text-[var(--t-text-secondary)]">
            {TERMS_SUBTITLE}
          </p>
        </div>
      </div>

      <div className="mt-5 max-h-[48vh] space-y-2.5 overflow-y-auto pr-1">
        {TERMS_CLAUSES.map((clause) => (
          <div
            key={clause.id}
            className="rounded-xl border border-[var(--t-border)] bg-[var(--t-surface-elevated)] p-3.5"
          >
            <h2 className="text-xs font-semibold text-[var(--t-text)]">
              {clause.heading}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--t-text-secondary)]">
              {clause.body}
            </p>
          </div>
        ))}
      </div>

      <div className="mt-5 flex items-center justify-between border-t border-[var(--t-border)] pt-4">
        <div className="flex items-center gap-1.5 text-[11px] text-[var(--t-text-muted)]">
          <Sparkles className="h-3.5 w-3.5 text-[var(--t-accent)]" />
          <span>Version {TERMS_VERSION} • GPL-3.0</span>
        </div>

        {accepted ? (
          <div className="flex items-center gap-1.5 rounded-lg bg-[var(--t-success)]/12 px-3 py-1.5 text-xs font-medium text-[var(--t-success)]">
            <CheckCircle2 className="h-4 w-4" />
            Accepted
          </div>
        ) : (
          <ProgressButton
            status={btnState}
            idleLabel="I Agree"
            loadingLabel="Saving..."
            doneLabel="Accepted"
            onClick={() => void handleAccept()}
            className="rounded-lg bg-[var(--t-accent)] px-5 py-2 text-xs font-semibold text-white hover:bg-[var(--t-accent-hover)]"
          />
        )}
      </div>
    </div>
  );

  if (asModal) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-6 backdrop-blur-[2px]">
        {card}
      </div>
    );
  }

  return (
    <div className="flex h-full items-start justify-center overflow-y-auto p-8">
      {card}
    </div>
  );
}
