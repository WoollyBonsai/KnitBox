import { CheckCircle2, ScrollText, Sparkles } from "lucide-react";
import {
  TERMS_CLAUSES,
  TERMS_SUBTITLE,
  TERMS_TITLE,
  TERMS_VERSION,
} from "../data/termsContent";

interface TermsViewProps {
  acceptedVersion: string | null;
  onAccept: () => Promise<void>;
  asModal?: boolean;
}

export function TermsView({ acceptedVersion, onAccept, asModal }: TermsViewProps) {
  const accepted = acceptedVersion === TERMS_VERSION;

  const content = (
    <div className="mx-auto w-full max-w-2xl rounded-2xl border border-[#283148] bg-[#141824] p-6 shadow-xl">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#5b6cff]/20 text-[#82aaff]">
          <ScrollText className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-lg font-bold text-[#e6eaf5]">{TERMS_TITLE}</h1>
          <p className="mt-1 text-xs text-[#8c96b2]">{TERMS_SUBTITLE}</p>
        </div>
      </div>

      <div className="mt-5 max-h-[52vh] space-y-3 overflow-y-auto pr-1">
        {TERMS_CLAUSES.map((clause) => (
          <div
            key={clause.id}
            className="rounded-xl border border-[#283148] bg-[#0e111a] p-4"
          >
            <h2 className="text-sm font-semibold text-[#e6eaf5]">{clause.heading}</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9ca7c4]">
              {clause.body}
            </p>
          </div>
        ))}
      </div>

      <div className="mt-5 flex items-center justify-between border-t border-[#283148] pt-4">
        <div className="flex items-center gap-1.5 text-[11px] text-[#8c96b2]">
          <Sparkles className="h-3.5 w-3.5 text-[#00d1a8]" />
          <span>Version {TERMS_VERSION} • GPL-3.0</span>
        </div>

        {accepted ? (
          <div className="flex items-center gap-1.5 rounded-lg bg-[#00b894]/15 px-3 py-1.5 text-xs font-medium text-[#00d1a8]">
            <CheckCircle2 className="h-4 w-4" />
            Accepted
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void onAccept()}
            className="rounded-lg bg-[#00b894] px-4 py-2 text-xs font-semibold text-[#0b1416] hover:bg-[#00d1a8]"
          >
            I Agree (Sounds Fun)
          </button>
        )}
      </div>
    </div>
  );

  if (asModal) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6 backdrop-blur-xs">
        {content}
      </div>
    );
  }

  return <div className="flex h-full items-start justify-center overflow-y-auto p-8">{content}</div>;
}
