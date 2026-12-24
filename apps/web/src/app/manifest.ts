import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Confluence',
    short_name: 'Confluence',
    description: 'A shared planning board that keeps working offline.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#eef3f1',
    theme_color: '#eef3f1',
    icons: [
      { src: '/icons/192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [{ name: 'Sample board', url: '/demo' }],
  };
}
