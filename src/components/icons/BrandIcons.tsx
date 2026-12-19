import type { Protocol } from "../../types";

export function CloudflareIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className}>
      <path
        d="M23.7 21.8H8.6a4.1 4.1 0 0 1-.5-8.17A5.6 5.6 0 0 1 18.8 11a4.7 4.7 0 0 1 5.6 3.55 3.65 3.65 0 0 1-.7 7.25Z"
        fill="#F38020"
      />
      <path
        d="M24.6 15.6h-.55a3.7 3.7 0 0 1 .05.6 3.6 3.6 0 0 1-3.6 3.6H9.8a2.3 2.3 0 0 0-.2 4.58h15a4.4 4.4 0 0 0 0-8.78Z"
        fill="#FAAE40"
      />
    </svg>
  );
}

export function WarpBadgeIcon({
  connected,
  className = "h-4 w-4",
}: {
  connected: boolean;
  className?: string;
}) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className}>
      <path
        d="M12 2.5L4 5.8v5.7c0 5.05 3.4 9.65 8 10.95 4.6-1.3 8-5.9 8-10.95V5.8L12 2.5Z"
        fill={connected ? "#2563eb" : "none"}
        stroke={connected ? "#60a5fa" : "currentColor"}
        strokeWidth="1.8"
      />
      {connected ? (
        <path
          d="M8.8 12.2l2.1 2.2 4.5-4.6"
          stroke="#ffffff"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M9 12h6"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

export function ShellIcon({
  id,
  className = "h-4 w-4",
}: {
  id: string;
  className?: string;
}) {
  if (id === "pwsh" || id === "powershell") {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className}>
        <rect x="2.5" y="4" width="19" height="16" rx="3.5" fill="#1d4ed8" />
        <path
          d="M7.2 8.8l4.2 3.2-4.2 3.2M12.2 15.4h4.3"
          stroke="#ffffff"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (id === "cmd") {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className}>
        <rect x="2.5" y="4" width="19" height="16" rx="3.5" fill="#1e293b" />
        <path
          d="M6.8 9.2l3 2.8-3 2.8M11.8 15h5"
          stroke="#e2e8f0"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className}>
      <rect x="2.5" y="4" width="19" height="16" rx="3.5" fill="#0f766e" />
      <path
        d="M7 9l3.5 3L7 15M12 15h4.5"
        stroke="#ffffff"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ProtocolIcon({
  protocol,
  className = "h-4 w-4",
}: {
  protocol: Protocol;
  className?: string;
}) {
  switch (protocol) {
    case "ssh":
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className}>
          <rect x="2.5" y="4" width="19" height="16" rx="3.5" fill="#1085ee" />
          <path
            d="M7.2 9l3.6 3-3.6 3M12.2 15h4.6"
            stroke="#ffffff"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "sftp":
    case "ftp":
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className}>
          <path
            d="M3 6.5A2.5 2.5 0 0 1 5.5 4h4.2l2 2.2H18.5A2.5 2.5 0 0 1 21 8.7v8.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-11Z"
            fill="#4f46e5"
          />
          <path
            d="M9 13.5h6m0 0-2-2m2 2-2 2"
            stroke="#ffffff"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "rdp":
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className}>
          <rect x="2.5" y="4" width="19" height="13" rx="2.5" fill="#0284c7" />
          <path d="M9 20h6M12 17v3" stroke="#0284c7" strokeWidth="2" strokeLinecap="round" />
          <path
            d="M7.5 8.2h4v4h-4zM12.5 8.2h4v4h-4z"
            fill="#ffffff"
            fillOpacity="0.92"
          />
        </svg>
      );
    case "vnc":
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className}>
          <rect x="2.5" y="4" width="19" height="13" rx="2.5" fill="#7c3aed" />
          <circle cx="12" cy="10.5" r="3.2" stroke="#ffffff" strokeWidth="1.7" />
          <path d="M9 20h6M12 17v3" stroke="#7c3aed" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case "browser":
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className}>
          <circle cx="12" cy="12" r="9" fill="#0d9488" />
          <ellipse cx="12" cy="12" rx="4.2" ry="8.5" stroke="#ffffff" strokeWidth="1.4" />
          <path d="M3.5 12h17" stroke="#ffffff" strokeWidth="1.4" />
        </svg>
      );
    case "serial":
    case "telnet":
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className}>
          <rect x="3" y="6" width="18" height="12" rx="3" fill="#b45309" />
          <circle cx="8" cy="11" r="1.2" fill="#ffffff" />
          <circle cx="12" cy="11" r="1.2" fill="#ffffff" />
          <circle cx="16" cy="11" r="1.2" fill="#ffffff" />
          <circle cx="10" cy="14" r="1.2" fill="#ffffff" />
          <circle cx="14" cy="14" r="1.2" fill="#ffffff" />
        </svg>
      );
    default:
      return <ShellIcon id="powershell" className={className} />;
  }
}
