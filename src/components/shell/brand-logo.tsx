import { useId, type SVGProps } from "react";

export function BrandLogo(props: SVGProps<SVGSVGElement>) {
  const id = useId();
  const bgId = `${id}-bg`;
  const glowId = `${id}-glow`;
  const candleMidId = `${id}-candle-mid`;
  const candleHighId = `${id}-candle-high`;
  const sparkId = `${id}-spark`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      {...props}
    >
      <defs>
        <linearGradient id={bgId} x1="8" y1="4" x2="56" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1b2226" />
          <stop offset="100%" stopColor="#0b0e11" />
        </linearGradient>
        <radialGradient id={glowId} cx="76%" cy="22%" r="62%">
          <stop offset="0%" stopColor="#10b981" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={candleMidId} x1="32" y1="26" x2="32" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#34d399" />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
        <linearGradient id={candleHighId} x1="47" y1="15" x2="47" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6ee7b7" />
          <stop offset="100%" stopColor="#10b981" />
        </linearGradient>
        <linearGradient id={sparkId} x1="17" y1="11" x2="17" y2="25" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#a7f3d0" />
        </linearGradient>
      </defs>

      <rect width="64" height="64" rx="16" fill={`url(#${bgId})`} />
      <rect width="64" height="64" rx="16" fill={`url(#${glowId})`} />
      <rect
        x="0.75"
        y="0.75"
        width="62.5"
        height="62.5"
        rx="15.25"
        stroke="#ffffff"
        strokeOpacity="0.12"
        strokeWidth="1.5"
      />

      <path
        d="M17 11C17.45 15.1 19.9 17.55 24 18C19.9 18.45 17.45 20.9 17 25C16.55 20.9 14.1 18.45 10 18C14.1 17.55 16.55 15.1 17 11Z"
        fill={`url(#${sparkId})`}
      />

      <path d="M17 32V52" stroke="#a1a1aa" strokeWidth="3" strokeLinecap="round" />
      <rect x="12.5" y="36" width="9" height="13" rx="2.5" fill="#f4f4f5" />

      <path d="M32 21V48" stroke="#10b981" strokeWidth="3" strokeLinecap="round" />
      <rect x="27.5" y="26" width="9" height="18" rx="2.5" fill={`url(#${candleMidId})`} />

      <path d="M47 11V41" stroke="#34d399" strokeWidth="3" strokeLinecap="round" />
      <rect x="42.5" y="15" width="9" height="21" rx="2.5" fill={`url(#${candleHighId})`} />
    </svg>
  );
}
