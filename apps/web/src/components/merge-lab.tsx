'use client';

import { useMemo, useState } from 'react';
import type * as Y from 'yjs';

import { changeSubject, diffBoards, forkBoard, mergeInto, readBoard, type BoardView, type Change } from '@confluence/board';

import { useBoardView } from '@/lib/use-board';

import { Board, type Stream } from './board';
import { CardDialog } from './card-dialog';
import { Close, Merge, Offline } from './icons';

export interface MergeResult {
  fromA: Change[];
  fromB: Change[];
  /** Things both copies changed, with what every copy shows now. */
  both: { subject: string; outcome: string }[];
  marks: Map<string, Stream>;
}

export function describe(change: Change): string {
  switch (change.kind) {
    case 'title':
      return `Renamed the board to “${change.to}”`;
    case 'column-added':
      return `Added the column ${change.name}`;
    case 'column-removed':
      return `Removed ${change.name}${change.cards ? ` with ${change.cards} ${change.cards === 1 ? 'card' : 'cards'}` : ''}`;
    case 'column-restored':
      return `Restored ${change.name}`;
    case 'column-renamed':
      return `Renamed ${change.from} to ${change.to}`;
    case 'card-added':
      return `Added “${change.title}” to ${change.column}`;
    case 'card-removed':
      return `Removed “${change.title}”`;
    case 'card-moved':
      return `Moved “${change.title}” to ${change.to}`;
    case 'card-renamed':
      return `Renamed “${change.from}” to “${change.to}”`;
    case 'card-edited': {
      const names = change.fields.map((f) => (f === 'assignee' ? 'person' : f === 'due' ? 'due date' : 'labels'));
      return `Changed the ${names.join(' and ')} on “${change.title}”`;
    }
  }
}

/** Where a card or column ended up after the merge, in words. */
function outcome(subject: string, merged: BoardView): string {
  if (subject === 'board') return `The board is called “${merged.title}” on every copy.`;
  for (const column of merged.columns) {
    if (column.id === subject) return `Every copy shows the column as ${column.name}.`;
    const card = column.cards.find((c) => c.id === subject);
    if (card) return `Every copy shows “${card.title}” in ${column.name}.`;
  }
  const archived = merged.archived.find((c) => c.id === subject || c.cards.some((card) => card.id === subject));
  if (archived) return `It sits in the removed column ${archived.name}, ready to restore.`;
  return 'It was removed on one copy, so it is gone from every copy.';
}

/**
 * Two copies of the board, both offline: change each one, then merge them. This is the same
 * merge the sync server does, run here in the browser so it can be watched.
 */
export function MergeLab({
  doc,
  secondName,
  announce,
  onError,
  onDone,
}: {
  doc: Y.Doc;
  secondName: string;
  announce: (message: string) => void;
  onError: (message: string) => void;
  onDone: (result: MergeResult | null) => void;
}) {
  const [copies] = useState(() => ({ base: readBoard(doc), a: forkBoard(doc), b: forkBoard(doc) }));
  const [merging, setMerging] = useState(false);
  const [editing, setEditing] = useState<{ stream: 'a' | 'b'; cardId: string } | null>(null);
  const viewA = useBoardView(copies.a);
  const viewB = useBoardView(copies.b);
  const changesA = useMemo(() => (viewA ? diffBoards(copies.base, viewA) : []), [copies.base, viewA]);
  const changesB = useMemo(() => (viewB ? diffBoards(copies.base, viewB) : []), [copies.base, viewB]);
  const nothing = changesA.length + changesB.length === 0;

  const merge = () => {
    setMerging(true);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.setTimeout(
      () => {
        mergeInto(doc, copies.a);
        mergeInto(doc, copies.b);
        const merged = readBoard(doc);
        const subjectsA = new Set(changesA.map(changeSubject));
        const subjectsB = new Set(changesB.map(changeSubject));
        const marks = new Map<string, Stream>();
        for (const s of subjectsA) marks.set(s, subjectsB.has(s) ? 'both' : 'a');
        for (const s of subjectsB) if (!marks.has(s)) marks.set(s, 'b');
        const both = [...subjectsA].filter((s) => subjectsB.has(s)).map((s) => ({ subject: s, outcome: outcome(s, merged) }));
        announce(`Merged ${changesA.length + changesB.length} changes from two copies.`);
        onDone({ fromA: changesA, fromB: changesB, both, marks });
      },
      reduced ? 0 : 420,
    );
  };

  if (!viewA || !viewB) return null;

  return (
    <>
      <div className="lab-bar" role="group" aria-label="Two copies">
        <Merge />
        <p>
          <strong>Two copies, both offline.</strong> Change either one; nothing reaches the board until you merge.
        </p>
        <div className="actions">
          <button className="btn" type="button" onClick={() => onDone(null)}>
            Discard copies
          </button>
          <button className="btn btn-primary" type="button" disabled={nothing || merging} onClick={merge}>
            <Merge /> Merge copies
          </button>
        </div>
      </div>
      <div className="lanes" data-merging={merging}>
        {(
          [
            ['a', 'This laptop', copies.a, viewA, changesA],
            ['b', secondName, copies.b, viewB, changesB],
          ] as const
        ).map(([stream, name, copy, view, changes]) => (
          <section className="lane" data-stream={stream} key={stream} aria-label={name}>
            <div className="lane-head">
              <h2>{name}</h2>
              <span className="state">
                <Offline /> Offline
              </span>
              <span className="changes num" aria-live="polite">
                {changes.length ? (
                  <>
                    <strong>{changes.length}</strong> {changes.length === 1 ? 'change' : 'changes'}
                  </>
                ) : (
                  'No changes yet'
                )}
              </span>
            </div>
            <Board
              doc={copy}
              view={view}
              label={`${name} copy`}
              onOpenCard={(cardId) => setEditing({ stream, cardId })}
              announce={announce}
              onError={onError}
            />
          </section>
        ))}
      </div>
      {editing && (
        <CardDialog
          doc={editing.stream === 'a' ? copies.a : copies.b}
          view={editing.stream === 'a' ? viewA : viewB}
          cardId={editing.cardId}
          create={false}
          onClose={() => setEditing(null)}
          onDeleted={(title) => announce(`Deleted “${title}” on this copy.`)}
        />
      )}
    </>
  );
}

export function MergeReport({ result, secondName, onClose }: { result: MergeResult; secondName: string; onClose: () => void }) {
  const total = result.fromA.length + result.fromB.length;
  const lists: [string, string, string[]][] = [
    ['a', 'From this laptop', result.fromA.map(describe)],
    ['b', `From ${secondName}`, result.fromB.map(describe)],
    ['both', 'Changed on both', result.both.map((b) => b.outcome)],
  ];
  return (
    <section className="report" aria-labelledby="report-title">
      <div className="report-head">
        <h2 id="report-title">Merged</h2>
        <p className="num">
          {total} {total === 1 ? 'change' : 'changes'}, nothing lost{result.both.length ? `, ${result.both.length} touched on both copies` : ''}.
        </p>
        <button className="icon-btn" type="button" aria-label="Close the merge report" onClick={onClose}>
          <Close />
        </button>
      </div>
      <div className="report-cols">
        {lists.map(([stream, title, items]) => (
          <div className="report-col" key={stream} style={stream === 'both' ? undefined : { ['--lane' as string]: `var(--stream-${stream})` }}>
            <h3>
              <span className="bar" aria-hidden="true" />
              {title}
            </h3>
            {items.length ? (
              <ul>
                {items.map((text, i) => (
                  <li key={i}>{text}</li>
                ))}
              </ul>
            ) : (
              <p className="none" style={{ margin: 0 }}>
                {stream === 'both' ? 'No edits overlapped.' : 'No changes.'}
              </p>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
