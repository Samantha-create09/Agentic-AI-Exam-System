export default function ClassroomIcon({ size = 18 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="#F4B400"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <rect x="2" y="4" width="20" height="14" rx="2" />
      <path d="M8 20h8" />
      <path d="M12 18v2" />
      <circle cx="9.5" cy="10" r="1.5" />
      <path d="M6.5 14c.6-1.3 1.7-2 3-2s2.4.7 3 2" />
      <circle cx="15" cy="9.5" r="1.25" />
      <path d="M13 13.8c.5-1 1.3-1.5 2.2-1.5 1.1 0 2 .6 2.5 1.7" />
    </svg>
  );
}
