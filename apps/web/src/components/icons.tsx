import type { SVGProps } from 'react';

/** One outline set at a 1.5px stroke, 16px by default, drawn for this app. */
function Icon({ size = 16, children, ...rest }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

type P = SVGProps<SVGSVGElement> & { size?: number };

/** The mark: two streams meeting and running on as one. */
export function Mark({ size = 22, ...rest }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false" {...rest}>
      <path d="M4 3c0 6 8 6 8 12v6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M20 3c0 6-8 6-8 12" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" opacity="0.55" />
    </svg>
  );
}

export const Plus = (p: P) => (
  <Icon {...p}>
    <path d="M8 3v10M3 8h10" />
  </Icon>
);
export const Undo = (p: P) => (
  <Icon {...p}>
    <path d="M5.5 3.5 3 6l2.5 2.5" />
    <path d="M3 6h6.5a3.5 3.5 0 0 1 0 7H7" />
  </Icon>
);
export const Redo = (p: P) => (
  <Icon {...p}>
    <path d="M10.5 3.5 13 6l-2.5 2.5" />
    <path d="M13 6H6.5a3.5 3.5 0 0 0 0 7H9" />
  </Icon>
);
export const Search = (p: P) => (
  <Icon {...p}>
    <circle cx="7" cy="7" r="4.25" />
    <path d="m10.25 10.25 3 3" />
  </Icon>
);
export const More = (p: P) => (
  <Icon {...p}>
    <circle cx="3.5" cy="8" r="0.6" fill="currentColor" />
    <circle cx="8" cy="8" r="0.6" fill="currentColor" />
    <circle cx="12.5" cy="8" r="0.6" fill="currentColor" />
  </Icon>
);
export const Close = (p: P) => (
  <Icon {...p}>
    <path d="m4 4 8 8M12 4l-8 8" />
  </Icon>
);
export const Calendar = (p: P) => (
  <Icon {...p} size={p.size ?? 13}>
    <rect x="2.5" y="3.5" width="11" height="10" rx="2" />
    <path d="M2.5 6.5h11M5.5 2v2.5M10.5 2v2.5" />
  </Icon>
);
export const Boards = (p: P) => (
  <Icon {...p}>
    <rect x="2" y="2.5" width="3.5" height="11" rx="1" />
    <rect x="6.25" y="2.5" width="3.5" height="7" rx="1" />
    <rect x="10.5" y="2.5" width="3.5" height="9" rx="1" />
  </Icon>
);
export const Pulse = (p: P) => (
  <Icon {...p}>
    <path d="M1.5 8.5h3l1.5-4 3 8 1.5-4h4" />
  </Icon>
);
export const History = (p: P) => (
  <Icon {...p}>
    <path d="M2.8 8a5.2 5.2 0 1 0 1.5-3.7" />
    <path d="M2.5 2.5v2.2h2.2" />
    <path d="M8 5v3.2l2 1.3" />
  </Icon>
);
export const Merge = (p: P) => (
  <Icon {...p}>
    <path d="M3.5 2.5c0 4 4.5 4 4.5 8v3" />
    <path d="M12.5 2.5c0 4-4.5 4-4.5 8" />
  </Icon>
);
export const Sun = (p: P) => (
  <Icon {...p} size={p.size ?? 14}>
    <circle cx="8" cy="8" r="3" />
    <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1" />
  </Icon>
);
export const Moon = (p: P) => (
  <Icon {...p} size={p.size ?? 14}>
    <path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5Z" />
  </Icon>
);
export const Monitor = (p: P) => (
  <Icon {...p} size={p.size ?? 14}>
    <rect x="1.5" y="2.5" width="13" height="9" rx="1.5" />
    <path d="M5.5 14h5M8 11.5V14" />
  </Icon>
);
export const Menu = (p: P) => (
  <Icon {...p}>
    <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
  </Icon>
);
export const Offline = (p: P) => (
  <Icon {...p} size={p.size ?? 13}>
    <path d="M2 2l12 12M5.5 8.6a4 4 0 0 1 2.2-1.1M3 6.2a7.5 7.5 0 0 1 2.3-1.5M10.6 6.6a4 4 0 0 1 1.1.8M13 6.2a7.5 7.5 0 0 0-5-2.1" />
    <circle cx="8" cy="12" r="0.6" fill="currentColor" />
  </Icon>
);
export const ChevronLeft = (p: P) => (
  <Icon {...p}>
    <path d="m10 3.5-4.5 4.5 4.5 4.5" />
  </Icon>
);
export const ChevronRight = (p: P) => (
  <Icon {...p}>
    <path d="m6 3.5 4.5 4.5L6 12.5" />
  </Icon>
);
export const Trash = (p: P) => (
  <Icon {...p}>
    <path d="M2.5 4.5h11M6.5 4.5V3h3v1.5M4 4.5l.7 8.5a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9l.7-8.5" />
  </Icon>
);
export const Share = (p: P) => (
  <Icon {...p}>
    <path d="M6.5 9.5 9.5 6.5" />
    <path d="M7.5 4.5 9 3a2.83 2.83 0 0 1 4 4l-1.5 1.5M8.5 11.5 7 13a2.83 2.83 0 0 1-4-4l1.5-1.5" />
  </Icon>
);
export const Pencil = (p: P) => (
  <Icon {...p}>
    <path d="M10.5 2.5 13.5 5.5 6 13H3v-3z" />
  </Icon>
);
export const Download = (p: P) => (
  <Icon {...p}>
    <path d="M8 2.5v7.5M5 7l3 3 3-3M3 13.5h10" />
  </Icon>
);
export const SignOut = (p: P) => (
  <Icon {...p}>
    <path d="M6.5 2.5h-3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h3M10.5 5l3 3-3 3M13.5 8H6" />
  </Icon>
);
export const Eye = (p: P) => (
  <Icon {...p} size={p.size ?? 13}>
    <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8Z" />
    <circle cx="8" cy="8" r="1.75" />
  </Icon>
);
export const Copy = (p: P) => (
  <Icon {...p}>
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
    <path d="M10.5 5.5V3.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" />
  </Icon>
);
export const Notes = (p: P) => (
  <Icon {...p} size={p.size ?? 13}>
    <path d="M3 4.5h10M3 8h10M3 11.5h6" />
  </Icon>
);
export const CheckSquare = (p: P) => (
  <Icon {...p} size={p.size ?? 13}>
    <rect x="2.5" y="2.5" width="11" height="11" rx="2.5" />
    <path d="m5.5 8.2 1.8 1.8 3.4-3.8" />
  </Icon>
);
export const Bold = (p: P) => (
  <Icon {...p}>
    <path d="M5 3h3.8a2.5 2.5 0 0 1 0 5H5zM5 8h4.4a2.5 2.5 0 0 1 0 5H5z" />
  </Icon>
);
export const Italic = (p: P) => (
  <Icon {...p}>
    <path d="M7 3h5M4 13h5M9.5 3l-3 10" />
  </Icon>
);
export const ListBullets = (p: P) => (
  <Icon {...p}>
    <path d="M6.5 4h7M6.5 8h7M6.5 12h7" />
    <circle cx="3" cy="4" r=".6" fill="currentColor" />
    <circle cx="3" cy="8" r=".6" fill="currentColor" />
    <circle cx="3" cy="12" r=".6" fill="currentColor" />
  </Icon>
);
export const ListNumbers = (p: P) => (
  <Icon {...p}>
    <path d="M6.5 4h7M6.5 8h7M6.5 12h7M2.5 3l1-.5V5.5M2.4 7.4c.3-.5 1.6-.6 1.6.3 0 .7-1.6 1.3-1.6 2.3H4M2.4 11h1.4l-.8 1c.6 0 1 .3 1 .8s-.5.9-1.6.6" />
  </Icon>
);
export const Grip = (p: P) => (
  <Icon {...p}>
    <circle cx="6" cy="4" r=".7" fill="currentColor" stroke="none" />
    <circle cx="10" cy="4" r=".7" fill="currentColor" stroke="none" />
    <circle cx="6" cy="8" r=".7" fill="currentColor" stroke="none" />
    <circle cx="10" cy="8" r=".7" fill="currentColor" stroke="none" />
    <circle cx="6" cy="12" r=".7" fill="currentColor" stroke="none" />
    <circle cx="10" cy="12" r=".7" fill="currentColor" stroke="none" />
  </Icon>
);
