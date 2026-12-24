import type { BoardView, CardView } from './model';

/** One readable difference between two snapshots of a board. */
export type Change =
  | { kind: 'title'; from: string; to: string }
  | { kind: 'column-added'; columnId: string; name: string }
  | { kind: 'column-removed'; columnId: string; name: string; cards: number }
  | { kind: 'column-restored'; columnId: string; name: string }
  | { kind: 'column-renamed'; columnId: string; from: string; to: string }
  | { kind: 'card-added'; cardId: string; title: string; column: string }
  | { kind: 'card-removed'; cardId: string; title: string; column: string }
  | { kind: 'card-moved'; cardId: string; title: string; from: string; to: string }
  | { kind: 'card-renamed'; cardId: string; from: string; to: string }
  | { kind: 'card-edited'; cardId: string; title: string; fields: ('labels' | 'assignee' | 'due')[] };

/** The id of the card or column a change is about (the board itself for a title change). */
export function changeSubject(change: Change): string {
  if (change.kind === 'title') return 'board';
  return 'cardId' in change ? change.cardId : change.columnId;
}

interface Placed {
  card: CardView;
  column: string;
}

function cardIndex(view: BoardView): Map<string, Placed> {
  const index = new Map<string, Placed>();
  for (const column of view.columns) for (const card of column.cards) index.set(card.id, { card, column: column.name });
  for (const column of view.archived) for (const card of column.cards) index.set(card.id, { card, column: `${column.name} (removed)` });
  for (const card of view.orphans) index.set(card.id, { card, column: 'no column' });
  return index;
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * What changed from `before` to `after`, in board order. Reordering inside one column is not
 * reported; it is rarely what someone wants to read about.
 */
export function diffBoards(before: BoardView, after: BoardView): Change[] {
  const changes: Change[] = [];
  if (before.title !== after.title) changes.push({ kind: 'title', from: before.title, to: after.title });

  const beforeLive = new Map(before.columns.map((c) => [c.id, c]));
  const beforeArchived = new Map(before.archived.map((c) => [c.id, c]));
  const afterLive = new Map(after.columns.map((c) => [c.id, c]));
  for (const column of after.columns) {
    const old = beforeLive.get(column.id);
    if (!old) {
      changes.push(
        beforeArchived.has(column.id)
          ? { kind: 'column-restored', columnId: column.id, name: column.name }
          : { kind: 'column-added', columnId: column.id, name: column.name },
      );
    } else if (old.name !== column.name) {
      changes.push({ kind: 'column-renamed', columnId: column.id, from: old.name, to: column.name });
    }
  }
  for (const column of before.columns) {
    if (!afterLive.has(column.id)) {
      const archived = after.archived.find((c) => c.id === column.id);
      changes.push({ kind: 'column-removed', columnId: column.id, name: column.name, cards: archived?.cards.length ?? column.cards.length });
    }
  }

  const was = cardIndex(before);
  const now = cardIndex(after);
  for (const [id, { card, column }] of now) {
    const old = was.get(id);
    if (!old) {
      changes.push({ kind: 'card-added', cardId: id, title: card.title, column });
      continue;
    }
    if (old.card.columnId !== card.columnId) changes.push({ kind: 'card-moved', cardId: id, title: card.title, from: old.column, to: column });
    if (old.card.title !== card.title) changes.push({ kind: 'card-renamed', cardId: id, from: old.card.title, to: card.title });
    const fields: ('labels' | 'assignee' | 'due')[] = [];
    if (!sameList(old.card.labels, card.labels)) fields.push('labels');
    if (old.card.assignee !== card.assignee) fields.push('assignee');
    if (old.card.due !== card.due) fields.push('due');
    if (fields.length) changes.push({ kind: 'card-edited', cardId: id, title: card.title, fields });
  }
  for (const [id, { card, column }] of was) {
    if (!now.has(id)) changes.push({ kind: 'card-removed', cardId: id, title: card.title, column });
  }
  return changes;
}
