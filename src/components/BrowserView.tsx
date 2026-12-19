import { useState } from "react";
import { ExternalLink, Globe, RotateCw } from "lucide-react";
import { api } from "../api";
import { CloudflareIcon } from "./icons/BrandIcons";

interface BrowserViewProps {
  initialUrl: string;
  tunneled?: boolean;
  routedEndpoint?: string;
}

export function BrowserView({
  initialUrl,
  tunneled,
  routedEndpoint,
}: BrowserViewProps) {
  const normalizedInitial =
    initialUrl.startsWith("http://") || initialUrl.startsWith("https://")
      ? initialUrl
      : tunneled && routedEndpoint
        ? `http://${routedEndpoint}`
        : `https://${initialUrl}`;

  const [urlInput, setUrlInput] = useState(normalizedInitial);
  const [activeUrl, setActiveUrl] = useState(normalizedInitial);
  const [frameKey, setFrameKey] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const navigate = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = urlInput.trim();
    if (!raw) return;
    const next =
      raw.startsWith("http://") || raw.startsWith("https://")
        ? raw
        : `https://${raw}`;
    setUrlInput(next);
    setActiveUrl(next);
    setFrameKey((k) => k + 1);
  };

  const openNativeWindow = async () => {
    setError(null);
    try {
      await api.openBrowserWindow(activeUrl, `KnitBox Browser · ${activeUrl}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex h-full flex-col bg-[var(--t-canvas)]">
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--t-border)] bg-[var(--t-surface)] px-3 py-2 text-xs">
        <Globe className="h-4 w-4 shrink-0 text-[var(--t-accent)]" />
        {tunneled && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-orange-500/15 px-2 py-0.5 text-[11px] font-semibold text-orange-400">
            <CloudflareIcon className="h-3 w-3" />
            Tunnel
          </span>
        )}
        <form onSubmit={navigate} className="flex flex-1 items-center gap-1.5">
          <input
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-[var(--t-border)] bg-[var(--t-input-bg)] px-3 py-1.5 font-mono text-xs text-[var(--t-text)] outline-none focus:border-[var(--t-accent)]"
          />
          <button
            type="submit"
            className="rounded-lg bg-[var(--t-accent)] px-3 py-1.5 font-semibold text-white hover:bg-[var(--t-accent-hover)]"
          >
            Go
          </button>
        </form>
        <button
          type="button"
          onClick={() => setFrameKey((k) => k + 1)}
          title="Reload embedded frame"
          className="rounded-lg border border-[var(--t-border)] bg-[var(--t-surface-elevated)] p-1.5 text-[var(--t-text-secondary)] hover:bg-[var(--t-hover)]"
        >
          <RotateCw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => void openNativeWindow()}
          title="Open in full native WebView2 window (bypasses X-Frame-Options)"
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--t-border)] bg-[var(--t-surface-elevated)] px-2.5 py-1.5 font-semibold text-[var(--t-text)] hover:bg-[var(--t-hover)]"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Native Window
        </button>
      </div>
      {error && (
        <div className="border-b border-[var(--t-danger)]/30 bg-[var(--t-danger)]/10 px-3 py-1.5 text-xs text-[var(--t-danger)]">
          {error}
        </div>
      )}
      <div className="relative min-h-0 flex-1 bg-white">
        <iframe
          key={frameKey}
          src={activeUrl}
          title={activeUrl}
          className="h-full w-full border-0"
          sandbox="allow-forms allow-modals allow-popups allow-same-origin allow-scripts"
        />
      </div>
    </div>
  );
}
