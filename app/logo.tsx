/**
 * Strata: a disc cut into layers by three tilted cuts, each at its own angle.
 * Drawn without a tile so it sits on any of the styles; the favicon
 * (`public/favicon.svg`) puts the same disc on a dark tile.
 */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="4 4 24 24"
      fill="#ff6a2b"
      aria-hidden="true"
      className="logo"
    >
      <path d="M5.97 10.38A11.5 11.5 0 0 1 24.72 8.5Z" />
      <path d="M5.14 12.21L25.89 10.14A11.5 11.5 0 0 1 27.5 15.93L4.62 14.33A11.5 11.5 0 0 1 5.14 12.21Z" />
      <path d="M4.5 16.07L27.38 17.67A11.5 11.5 0 0 1 26.82 19.9L6.05 21.77A11.5 11.5 0 0 1 4.5 16.07Z" />
      <path d="M7.21 23.42L25.97 21.73A11.5 11.5 0 0 1 7.21 23.42Z" />
    </svg>
  );
}
