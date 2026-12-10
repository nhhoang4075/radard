/** Sonar, the chat agent: the logo ring with two eyes and a monocle (same paths as design/logo/sonar.svg). Decorative. */
export function SonarFigure({ size = 96 }: { size?: number }) {
  return (
    <svg className="ch-sonar" width={size} height={size} viewBox="0 0 160 160" aria-hidden="true">
      <path className="ch-sonar-ring" d="M134 70A55 55 0 1 1 90 26" />
      <circle className="ch-sonar-signal" cx="121" cy="39" r="14" />
      <circle className="ch-sonar-eye" cx="58" cy="82" r="8" />
      <circle className="ch-sonar-eye" cx="100" cy="82" r="8" />
      <circle className="ch-sonar-lens" cx="100" cy="82" r="17" />
      <path className="ch-sonar-cord" d="M112 94Q120 104 110 114" />
    </svg>
  );
}
