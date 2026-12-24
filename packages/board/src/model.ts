import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import * as Y from 'yjs';

/**
 * The board document.
 *
 * Everything lives in five top-level Yjs maps keyed by id. Order is never stored as an array:
 * Yjs arrays have no "move", so two people moving the same card would duplicate it. Instead each
 * column and card carries a `position` string (fractional indexing) and lists are sorted by
 * (position, id) when read. A move rewrites one field, so concurrent moves of the same card
 * settle on one place, and concurrent inserts at the same spot both survive.
 *
 *   meta     title, accent, createdAt
 *   columns  id -> { name, position, deleted }
 *   cards    id -> { title, columnId, position, labels: Y.Map<labelId, true>, assignee, due, createdAt }
 *   labels   id -> { name, color }
 *   members  id -> { name, hue }
 *   checklist id -> { cardId, text, done, position }
 *
 * A card's description is rich text that people edit together as they type, so it is its own
 * top-level type, `description:<card id>` (a Y.XmlFragment the editor binds to). Top-level types
 * are found by name, so two devices that start the same card's description offline end up with
 * one shared text, never two rival copies. Checklist items are a flat map for the same reason:
 * each item is its own entry, so ticking one item and adding another at the same time both
 * survive, and an item never belongs to a list that two devices created separately.
 *
 * Columns are never removed from the document, only marked deleted. Someone offline may still be
 * adding a card to a column another person deleted; when the two merge, that card must still exist
 * somewhere it can be found and restored.
 */

export const BOARD_SCHEMA_VERSION = 1;

export const LIMITS = { boardTitle: 120, columnName: 60, cardTitle: 200, labelName: 30, memberName: 40, checkItem: 200, checkItems: 100 } as const;

export const ACCENTS = ['river', 'moss', 'ochre', 'slate'] as const;
export type Accent = (typeof ACCENTS)[number];

export const LABEL_COLORS = ['teal', 'blue', 'green', 'amber', 'red', 'grey'] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

export interface CardView {
  id: string;
  title: string;
  columnId: string;
  position: string;
  labels: string[];
  assignee: string | null;
  /** Calendar date, YYYY-MM-DD. */
  due: string | null;
  createdAt: number;
  /** The card's checklist, in order. */
  checklist: CheckItemView[];
  /** Whether the description has any content. */
  hasDescription: boolean;
}

export interface CheckItemView {
  id: string;
  text: string;
  done: boolean;
  position: string;
}

export interface ColumnView {
  id: string;
  name: string;
  position: string;
  cards: CardView[];
}

export interface ArchivedColumnView {
  id: string;
  name: string;
  cards: CardView[];
}

export interface LabelView {
  id: string;
  name: string;
  color: LabelColor;
}

export interface MemberView {
  id: string;
  name: string;
  /** 0-359: a stable hue for this person's initials, never used as data colour. */
  hue: number;
}

export interface BoardView {
  title: string;
  accent: Accent;
  columns: ColumnView[];
  archived: ArchivedColumnView[];
  /** Cards whose column is missing entirely. Should not happen; shown rather than lost. */
  orphans: CardView[];
  labels: LabelView[];
  members: MemberView[];
}

export class BoardError extends Error {}

// ---- Access ------------------------------------------------------------------------------

const meta = (doc: Y.Doc) => doc.getMap<unknown>('meta');
const columnsMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('columns');
const cardsMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('cards');
const labelsMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('labels');
const membersMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('members');
const checklistMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('checklist');

/** The name of a card's description in the document. */
export const descriptionName = (cardId: string) => `description:${cardId}`;

/** A card's description, the rich text the editor binds to. */
export function cardDescription(doc: Y.Doc, cardId: string): Y.XmlFragment {
  return doc.getXmlFragment(descriptionName(cardId));
}

export function createBoardDoc(): Y.Doc {
  return new Y.Doc();
}

export function newId(): string {
  return globalThis.crypto.randomUUID();
}

/** Sorted by position, then id, so every copy agrees on the order of two equal positions. */
function byPosition<T extends { position: string; id: string }>(a: T, b: T): number {
  if (a.position !== b.position) return a.position < b.position ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function clean(text: string, max: number, what: string): string {
  const value = text.replace(/\s+/g, ' ').trim();
  if (!value) throw new BoardError(`${what} can't be empty`);
  return value.slice(0, max);
}

function isDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

// ---- Reading -----------------------------------------------------------------------------

function hasDescription(doc: Y.Doc, cardId: string): boolean {
  // Only look: reading must not add a description to a card that has none.
  if (!doc.share.has(descriptionName(cardId))) return false;
  const text = cardDescription(doc, cardId);
  if (text.length === 0) return false;
  // An editor leaves one empty paragraph behind when everything is deleted.
  return text.toArray().some((node) => !(node instanceof Y.XmlElement) || node.length > 0 || node.nodeName !== 'paragraph');
}

function readCard(id: string, m: Y.Map<unknown>, checklist: CheckItemView[], described: boolean): CardView {
  const labels = m.get('labels');
  return {
    id,
    title: String(m.get('title') ?? ''),
    columnId: String(m.get('columnId') ?? ''),
    position: String(m.get('position') ?? ''),
    labels: labels instanceof Y.Map ? [...labels.keys()].sort() : [],
    assignee: (m.get('assignee') as string | null | undefined) ?? null,
    due: (m.get('due') as string | null | undefined) ?? null,
    createdAt: Number(m.get('createdAt') ?? 0),
    checklist,
    hasDescription: described,
  };
}

export function boardTitle(doc: Y.Doc): string {
  return (meta(doc).get('title') as string | undefined) ?? 'Untitled board';
}

/** A plain snapshot of the board, sorted and ready to render or compare. */
export function readBoard(doc: Y.Doc): BoardView {
  const accent = meta(doc).get('accent') as Accent | undefined;
  const allColumns = [...columnsMap(doc).entries()].map(([id, m]) => ({
    id,
    name: String(m.get('name') ?? ''),
    position: String(m.get('position') ?? ''),
    deleted: m.get('deleted') === true,
  }));
  const checks = new Map<string, CheckItemView[]>();
  for (const [id, m] of checklistMap(doc).entries()) {
    const cardId = String(m.get('cardId') ?? '');
    const item = { id, text: String(m.get('text') ?? ''), done: m.get('done') === true, position: String(m.get('position') ?? '') };
    const list = checks.get(cardId);
    if (list) list.push(item);
    else checks.set(cardId, [item]);
  }
  for (const list of checks.values()) list.sort(byPosition);
  const cardsByColumn = new Map<string, CardView[]>();
  for (const [id, m] of cardsMap(doc).entries()) {
    const card = readCard(id, m, checks.get(id) ?? [], hasDescription(doc, id));
    const list = cardsByColumn.get(card.columnId);
    if (list) list.push(card);
    else cardsByColumn.set(card.columnId, [card]);
  }
  for (const list of cardsByColumn.values()) list.sort(byPosition);

  const known = new Set(allColumns.map((c) => c.id));
  const sorted = allColumns.sort(byPosition);
  return {
    title: boardTitle(doc),
    accent: accent && ACCENTS.includes(accent) ? accent : 'river',
    columns: sorted
      .filter((c) => !c.deleted)
      .map((c) => ({ id: c.id, name: c.name, position: c.position, cards: cardsByColumn.get(c.id) ?? [] })),
    archived: sorted
      .filter((c) => c.deleted)
      .map((c) => ({ id: c.id, name: c.name, cards: cardsByColumn.get(c.id) ?? [] })),
    orphans: [...cardsByColumn.entries()].filter(([columnId]) => !known.has(columnId)).flatMap(([, cards]) => cards),
    labels: [...labelsMap(doc).entries()]
      .map(([id, m]) => ({ id, name: String(m.get('name') ?? ''), color: (m.get('color') as LabelColor) ?? 'grey' }))
      .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)),
    members: [...membersMap(doc).entries()]
      .map(([id, m]) => ({ id, name: String(m.get('name') ?? ''), hue: Number(m.get('hue') ?? 0) }))
      .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)),
  };
}

// ---- Ordering ----------------------------------------------------------------------------

/**
 * A position for slot `index` in `items` (already sorted, without the item being placed).
 * Two copies inserting at the same spot offline can produce equal positions; there is no key
 * between two equal keys, so that run is first given fresh, spread-out positions.
 */
function positionAt(items: { id: string; position: string }[], index: number, rewrite: (id: string, position: string) => void): string {
  const i = Math.max(0, Math.min(index, items.length));
  const before = items[i - 1];
  const after = items[i];
  if (before && after && before.position >= after.position) {
    const fresh = generateNKeysBetween(null, null, items.length);
    items.forEach((item, n) => {
      item.position = fresh[n]!;
      rewrite(item.id, item.position);
    });
    return generateKeyBetween(items[i - 1]?.position ?? null, items[i]?.position ?? null);
  }
  return generateKeyBetween(before?.position ?? null, after?.position ?? null);
}

// ---- Board -------------------------------------------------------------------------------

export interface InitOptions {
  title: string;
  columns?: string[];
  accent?: Accent;
}

/** Fills an empty document. Does nothing to one that already has a board, so it is safe to repeat. */
export function initBoard(doc: Y.Doc, { title, columns = ['To do', 'Doing', 'Done'], accent = 'river' }: InitOptions): void {
  if (meta(doc).has('createdAt')) return;
  doc.transact(() => {
    meta(doc).set('title', clean(title, LIMITS.boardTitle, 'Board title'));
    meta(doc).set('accent', accent);
    meta(doc).set('createdAt', Date.now());
    const keys = generateNKeysBetween(null, null, columns.length);
    columns.forEach((name, i) => {
      const column = new Y.Map<unknown>();
      column.set('name', clean(name, LIMITS.columnName, 'Column name'));
      column.set('position', keys[i]);
      columnsMap(doc).set(newId(), column);
    });
  });
}

export function setBoardTitle(doc: Y.Doc, title: string): void {
  meta(doc).set('title', clean(title, LIMITS.boardTitle, 'Board title'));
}

export function setAccent(doc: Y.Doc, accent: Accent): void {
  if (!ACCENTS.includes(accent)) throw new BoardError(`Unknown accent "${accent}"`);
  meta(doc).set('accent', accent);
}

// ---- Columns -----------------------------------------------------------------------------

function liveColumns(doc: Y.Doc) {
  return [...columnsMap(doc).entries()]
    .filter(([, m]) => m.get('deleted') !== true)
    .map(([id, m]) => ({ id, position: String(m.get('position') ?? '') }))
    .sort(byPosition);
}

function requireColumn(doc: Y.Doc, id: string): Y.Map<unknown> {
  const column = columnsMap(doc).get(id);
  if (!column || column.get('deleted') === true) throw new BoardError('That column no longer exists');
  return column;
}

/** Adds a column at `index` among the visible columns (at the end by default) and returns its id. */
export function addColumn(doc: Y.Doc, name: string, index = Infinity): string {
  const id = newId();
  doc.transact(() => {
    const column = new Y.Map<unknown>();
    column.set('name', clean(name, LIMITS.columnName, 'Column name'));
    column.set('position', positionAt(liveColumns(doc), index, (cid, p) => columnsMap(doc).get(cid)!.set('position', p)));
    columnsMap(doc).set(id, column);
  });
  return id;
}

export function renameColumn(doc: Y.Doc, id: string, name: string): void {
  requireColumn(doc, id).set('name', clean(name, LIMITS.columnName, 'Column name'));
}

export function moveColumn(doc: Y.Doc, id: string, index: number): void {
  doc.transact(() => {
    const column = requireColumn(doc, id);
    const others = liveColumns(doc).filter((c) => c.id !== id);
    column.set('position', positionAt(others, index, (cid, p) => columnsMap(doc).get(cid)!.set('position', p)));
  });
}

/** Hides a column and the cards in it. Nothing is erased, so it can be restored. */
export function deleteColumn(doc: Y.Doc, id: string): void {
  requireColumn(doc, id).set('deleted', true);
}

/** Brings a deleted column back at the end, with every card that was in it or was added to it since. */
export function restoreColumn(doc: Y.Doc, id: string): void {
  const column = columnsMap(doc).get(id);
  if (!column) throw new BoardError('That column no longer exists');
  doc.transact(() => {
    const live = liveColumns(doc);
    column.set('position', generateKeyBetween(live.at(-1)?.position ?? null, null));
    column.delete('deleted');
  });
}

// ---- Cards -------------------------------------------------------------------------------

function cardsIn(doc: Y.Doc, columnId: string, except?: string) {
  return [...cardsMap(doc).entries()]
    .filter(([id, m]) => id !== except && m.get('columnId') === columnId)
    .map(([id, m]) => ({ id, position: String(m.get('position') ?? '') }))
    .sort(byPosition);
}

function requireCard(doc: Y.Doc, id: string): Y.Map<unknown> {
  const card = cardsMap(doc).get(id);
  if (!card) throw new BoardError('That card no longer exists');
  return card;
}

export interface NewCard {
  title: string;
  labels?: string[];
  assignee?: string | null;
  due?: string | null;
}

/** Adds a card to a column at `index` (the end by default) and returns its id. */
export function addCard(doc: Y.Doc, columnId: string, fields: NewCard, index = Infinity): string {
  const id = newId();
  doc.transact(() => {
    requireColumn(doc, columnId);
    const card = new Y.Map<unknown>();
    card.set('title', clean(fields.title, LIMITS.cardTitle, 'Card title'));
    card.set('columnId', columnId);
    card.set('position', positionAt(cardsIn(doc, columnId), index, (cid, p) => cardsMap(doc).get(cid)!.set('position', p)));
    const labels = new Y.Map<true>();
    for (const label of fields.labels ?? []) labels.set(label, true);
    card.set('labels', labels);
    card.set('assignee', fields.assignee ?? null);
    card.set('due', fields.due && isDate(fields.due) ? fields.due : null);
    card.set('createdAt', Date.now());
    cardsMap(doc).set(id, card);
  });
  return id;
}

export interface CardChanges {
  title?: string;
  assignee?: string | null;
  due?: string | null;
}

/** Changes only the fields given, so two people editing different fields both keep their edit. */
export function updateCard(doc: Y.Doc, id: string, changes: CardChanges): void {
  doc.transact(() => {
    const card = requireCard(doc, id);
    if (changes.title !== undefined) card.set('title', clean(changes.title, LIMITS.cardTitle, 'Card title'));
    if (changes.assignee !== undefined) {
      if (changes.assignee !== null && !membersMap(doc).has(changes.assignee)) throw new BoardError('Unknown member');
      card.set('assignee', changes.assignee);
    }
    if (changes.due !== undefined) {
      if (changes.due !== null && !isDate(changes.due)) throw new BoardError('Due date must be YYYY-MM-DD');
      card.set('due', changes.due);
    }
  });
}

/** Moves a card to slot `index` of a column (it may be the column it is already in). */
export function moveCard(doc: Y.Doc, id: string, toColumnId: string, index: number): void {
  doc.transact(() => {
    const card = requireCard(doc, id);
    requireColumn(doc, toColumnId);
    const position = positionAt(cardsIn(doc, toColumnId, id), index, (cid, p) => cardsMap(doc).get(cid)!.set('position', p));
    if (card.get('columnId') !== toColumnId) card.set('columnId', toColumnId);
    card.set('position', position);
  });
}

export function deleteCard(doc: Y.Doc, id: string): void {
  doc.transact(() => {
    cardsMap(doc).delete(id);
    // Its checklist goes with it, in the same step, so undo brings both back.
    for (const [itemId, m] of checklistMap(doc).entries()) if (m.get('cardId') === id) checklistMap(doc).delete(itemId);
  });
}

// ---- Checklists --------------------------------------------------------------------------

function itemsOf(doc: Y.Doc, cardId: string, except?: string) {
  return [...checklistMap(doc).entries()]
    .filter(([id, m]) => id !== except && m.get('cardId') === cardId)
    .map(([id, m]) => ({ id, position: String(m.get('position') ?? '') }))
    .sort(byPosition);
}

function requireItem(doc: Y.Doc, id: string): Y.Map<unknown> {
  const item = checklistMap(doc).get(id);
  if (!item) throw new BoardError('That checklist item no longer exists');
  return item;
}

/** Adds an item to a card's checklist at `index` (the end by default) and returns its id. */
export function addCheckItem(doc: Y.Doc, cardId: string, text: string, index = Infinity): string {
  const id = newId();
  doc.transact(() => {
    requireCard(doc, cardId);
    const items = itemsOf(doc, cardId);
    if (items.length >= LIMITS.checkItems) throw new BoardError(`A checklist holds up to ${LIMITS.checkItems} items`);
    const item = new Y.Map<unknown>();
    item.set('cardId', cardId);
    item.set('text', clean(text, LIMITS.checkItem, 'Checklist item'));
    item.set('done', false);
    item.set('position', positionAt(items, index, (iid, p) => checklistMap(doc).get(iid)!.set('position', p)));
    checklistMap(doc).set(id, item);
  });
  return id;
}

/** Changes an item's text or ticks it; each is its own field, so both can change at once. */
export function updateCheckItem(doc: Y.Doc, id: string, changes: { text?: string; done?: boolean }): void {
  doc.transact(() => {
    const item = requireItem(doc, id);
    if (changes.text !== undefined) item.set('text', clean(changes.text, LIMITS.checkItem, 'Checklist item'));
    if (changes.done !== undefined) item.set('done', changes.done);
  });
}

export function deleteCheckItem(doc: Y.Doc, id: string): void {
  checklistMap(doc).delete(id);
}

/** Moves an item to slot `index` of its card's checklist. */
export function moveCheckItem(doc: Y.Doc, id: string, index: number): void {
  doc.transact(() => {
    const item = requireItem(doc, id);
    const cardId = String(item.get('cardId'));
    item.set('position', positionAt(itemsOf(doc, cardId, id), index, (iid, p) => checklistMap(doc).get(iid)!.set('position', p)));
  });
}

export function toggleLabel(doc: Y.Doc, cardId: string, labelId: string): void {
  doc.transact(() => {
    const labels = requireCard(doc, cardId).get('labels') as Y.Map<true>;
    if (!labelsMap(doc).has(labelId)) throw new BoardError('Unknown label');
    if (labels.has(labelId)) labels.delete(labelId);
    else labels.set(labelId, true);
  });
}

// ---- Labels and members ------------------------------------------------------------------

export function addLabel(doc: Y.Doc, name: string, color: LabelColor): string {
  if (!LABEL_COLORS.includes(color)) throw new BoardError(`Unknown label colour "${color}"`);
  const id = newId();
  const label = new Y.Map<unknown>();
  doc.transact(() => {
    label.set('name', clean(name, LIMITS.labelName, 'Label name'));
    label.set('color', color);
    labelsMap(doc).set(id, label);
  });
  return id;
}

/** People a card can be given to: a name and a stable hue for their initials. They belong to the
 * board itself and are separate from accounts. */
export function addMember(doc: Y.Doc, name: string, hue: number): string {
  const id = newId();
  const member = new Y.Map<unknown>();
  doc.transact(() => {
    member.set('name', clean(name, LIMITS.memberName, 'Name'));
    member.set('hue', ((Math.round(hue) % 360) + 360) % 360);
    membersMap(doc).set(id, member);
  });
  return id;
}

// ---- Copies ------------------------------------------------------------------------------

/** A separate copy of the board, as another device would hold after syncing once. */
export function forkBoard(doc: Y.Doc): Y.Doc {
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc), 'fork');
  return copy;
}

/** Sends `from` everything it lacks from `to`'s point of view: one direction of a sync. */
export function mergeInto(to: Y.Doc, from: Y.Doc, origin: unknown = 'merge'): void {
  Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)), origin);
}
