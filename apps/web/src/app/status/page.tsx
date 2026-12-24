import type { Metadata } from 'next';

import { Shell } from '@/components/shell';

import { SystemCheck } from '../system-check';

export const metadata: Metadata = { title: 'System check · Confluence' };

export default function StatusPage() {
  return (
    <Shell crumbs={<span aria-current="page">System check</span>}>
      <div className="title-row">
        <div className="title-block">
          <h1>System check</h1>
          <p className="finding">The web app, the sync server, the database and a live connection, checked from this browser.</p>
        </div>
      </div>
      <SystemCheck />
    </Shell>
  );
}
