/** Sonar, the chat agent: the logo ring with two eyes (same paths as design/logo/sonar.svg). Decorative. */
export function SonarFigure({ size = 96 }: { size?: number }) {
  return (
    <svg className="ch-sonar" width={size} height={size} viewBox="0 0 160 160" aria-hidden="true">
      <path className="ch-sonar-ring" pathLength="1" d="M134 70A55 55 0 1 1 90 26" />
      <path className="ch-sonar-wave" d="M122.9 17.1A22 22 0 0 1 142.9 37.1" />
      <path className="ch-sonar-wave ch-sonar-wave-far" d="M123.7 8.1A31 31 0 0 1 151.9 36.3" />
      <circle className="ch-sonar-signal" cx="121" cy="39" r="14" />
      <g className="ch-sonar-look">
        <circle className="ch-sonar-eye" cx="58" cy="82" r="8" />
        <circle className="ch-sonar-eye" cx="100" cy="82" r="8" />
      </g>
    </svg>
  );
}
