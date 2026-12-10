import "./logo.css";

/** The radard mark (concept B, same paths as design/logo/mark.svg), coloured with tokens. Decorative. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg className="rd-logo" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path className="rd-logo-outer" d="M42.58 20.05A19 19 0 1 1 27.95 5.42" />
      <path className="rd-logo-inner" d="M33.49 24.33A9.5 9.5 0 1 1 24.0 14.5" />
      <circle className="rd-logo-dot" cx="37.44" cy="10.56" r="5.2" />
    </svg>
  );
}
