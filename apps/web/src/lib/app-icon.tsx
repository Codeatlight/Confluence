import { ImageResponse } from 'next/og';

/**
 * The app icon: the two-stream mark in white on the river accent. `inset` shrinks the mark for
 * maskable icons, whose outer edge a phone may crop to a circle or squircle.
 */
export function appIcon(size: number, { inset = 0.2, rounded = true } = {}) {
  const mark = Math.round(size * (1 - inset * 2));
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#1b6c80',
          borderRadius: rounded ? size * 0.22 : 0,
        }}
      >
        <svg width={mark} height={mark} viewBox="0 0 24 24" fill="none">
          <path d="M4 3c0 6 8 6 8 12v6" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M20 3c0 6-8 6-8 12" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" opacity="0.6" />
        </svg>
      </div>
    ),
    { width: size, height: size },
  );
}
