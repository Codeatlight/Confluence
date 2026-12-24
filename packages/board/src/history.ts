import * as Y from 'yjs';

import { readBoard, type BoardView } from './model';

/** Top-level maps of a board document. Descriptions are XML fragments named `description:<card>`. */
const MAPS = ['meta', 'columns', 'cards', 'labels', 'members', 'checklist'];

/** Gets each top-level type of `doc` by name with its real type, so it can be read or tracked. */
function typesOf(doc: Y.Doc, names: Iterable<string>): Y.AbstractType<unknown>[] {
  const types: Y.AbstractType<unknown>[] = [];
  for (const name of new Set(names)) {
    if (MAPS.includes(name)) types.push(doc.getMap(name) as Y.AbstractType<unknown>);
    else if (name.startsWith('description:')) types.push(doc.getXmlFragment(name) as Y.AbstractType<unknown>);
  }
  return types;
}

/** A board as it was in a saved version: a document of its own, never synced anywhere. */
export function versionDoc(state: Uint8Array): Y.Doc {
  const doc = new Y.Doc({ gc: false });
  Y.applyUpdate(doc, state, 'version');
  typesOf(doc, doc.share.keys());
  return doc;
}

/** The board a saved version shows. */
export function readVersion(state: Uint8Array): BoardView {
  const doc = versionDoc(state);
  const view = readBoard(doc);
  doc.destroy();
  return view;
}

/**
 * The update that takes `current` back to how the board was in `state`, as ordinary new edits.
 *
 * Nothing is rewritten: the update undoes every change made since the version, the way Undo
 * would, so a device that was offline merges it like any other edit and keeps its own changes
 * made meanwhile. Cards added since are deleted, deleted ones come back with their descriptions
 * and checklists, renamed and moved ones go back.
 */
export function revertUpdate(current: Y.Doc, state: Uint8Array): Uint8Array {
  const past = new Y.Doc({ gc: false });
  Y.applyUpdate(past, state, 'version');
  const before = Y.encodeStateVector(past);
  const names = [...current.share.keys(), ...past.share.keys()];
  // Undo tracks only changes that arrive with this origin: everything since the version.
  const undo = new Y.UndoManager(typesOf(past, names), { trackedOrigins: new Set(['since']), captureTimeout: Number.POSITIVE_INFINITY });
  Y.applyUpdate(past, Y.encodeStateAsUpdate(current, before), 'since');
  undo.undo();
  const update = Y.encodeStateAsUpdate(past, Y.encodeStateVector(current));
  undo.destroy();
  past.destroy();
  return update;
}

/** Applies `revertUpdate` to `doc` in one transaction with the given origin. */
export function restoreVersion(doc: Y.Doc, state: Uint8Array, origin: unknown = 'restore'): void {
  Y.applyUpdate(doc, revertUpdate(doc, state), origin);
}
