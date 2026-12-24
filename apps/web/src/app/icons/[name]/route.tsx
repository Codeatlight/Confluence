import { appIcon } from '@/lib/app-icon';

export const dynamic = 'force-static';
export const dynamicParams = false;

const ICONS: Record<string, () => Response> = {
  '192.png': () => appIcon(192),
  '512.png': () => appIcon(512),
  // Full bleed with the mark in the inner safe circle, for phones that mask the edge.
  'maskable-512.png': () => appIcon(512, { inset: 0.3, rounded: false }),
};

export function generateStaticParams() {
  return Object.keys(ICONS).map((name) => ({ name }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  return ICONS[name]!();
}
