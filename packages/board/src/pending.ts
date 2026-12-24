import * as Y from 'yjs';

/**
 * The message the sync server sends after it has written changes to PostgreSQL: a Yjs snapshot
 * (state vector plus deletions) of everything stored for the board. Types 0 to 3 belong to the
 * standard Yjs WebSocket protocol; 4 is this app's own.
 */
export const MESSAGE_SAVED = 4;

/**
 * Sent by the server when a connection joins and whenever the person's role on the board changes
 * while they are connected: the role as a string ('owner', 'editor' or 'viewer').
 */
export const MESSAGE_ACCESS = 5;

/** What the server holds, encoded for the "saved" message. */
export function encodeSaved(doc: Y.Doc): Uint8Array {
  return Y.encodeSnapshot(Y.snapshot(doc));
}

/**
 * Calls `onChange` with the update of every edit made on this device (not ones arriving from
 * storage or from the server). Returns a function that stops listening.
 */
export function onLocalChange(doc: Y.Doc, onChange: (update: Uint8Array) => void): () => void {
  const handler = (update: Uint8Array, _origin: unknown, _doc: Y.Doc, tr: Y.Transaction) => {
    if (tr.local) onChange(update);
  };
  doc.on('update', handler);
  return () => doc.off('update', handler);
}

/**
 * The local edits a "saved" snapshot from the server does not contain yet. An edit counts as
 * saved only when every item it added and every deletion it made is in the snapshot, so a card
 * deleted offline stays pending until the server has stored the deletion.
 */
export function stillPending(updates: readonly Uint8Array[], saved: Uint8Array): Uint8Array[] {
  const snapshot = Y.decodeSnapshot(saved);
  return updates.filter((update) => !Y.snapshotContainsUpdate(snapshot, update));
}
