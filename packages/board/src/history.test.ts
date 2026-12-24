import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';

import {
  addCard,
  addCheckItem,
  cardDescription,
  createBoardDoc,
  deleteCard,
  forkBoard,
  initBoard,
  mergeInto,
  moveCard,
  readBoard,
  readVersion,
  restoreVersion,
  setBoardTitle,
  updateCard,
  updateCheckItem,
} from './index';

const titles = (doc: Y.Doc) => readBoard(doc).columns.map((c) => `${c.name}: ${c.cards.map((card) => card.title).join(', ')}`);

function board() {
  const doc = createBoardDoc();
  initBoard(doc, { title: 'Fest' });
  const [todo, doing] = readBoard(doc).columns.map((c) => c.id) as [string, string];
  return { doc, todo, doing };
}

describe('version history', () => {
  it('reads a saved version as its own board', () => {
    const { doc, todo } = board();
    addCard(doc, todo, { title: 'Book the hall' });
    const saved = Y.encodeStateAsUpdate(doc);
    addCard(doc, todo, { title: 'Print posters' });
    expect(readVersion(saved).columns[0]!.cards.map((c) => c.title)).toEqual(['Book the hall']);
  });

  it('restores an earlier version: added cards go, deleted ones come back with their details, moves and renames go back', () => {
    const { doc, todo, doing } = board();
    const hall = addCard(doc, todo, { title: 'Book the hall' });
    const posters = addCard(doc, todo, { title: 'Posters' });
    addCheckItem(doc, posters, 'Ask the print shop');
    cardDescription(doc, posters).insert(0, [new Y.XmlText('A3, 40 copies')]);
    const saved = Y.encodeStateAsUpdate(doc);
    const before = titles(doc);

    addCard(doc, doing, { title: 'Sound check' });
    deleteCard(doc, posters);
    moveCard(doc, hall, doing, 0);
    updateCard(doc, hall, { title: 'Book hall B' });
    setBoardTitle(doc, 'Fest 2027');

    restoreVersion(doc, saved);
    expect(titles(doc)).toEqual(before);
    expect(readBoard(doc).title).toBe('Fest');
    const back = readBoard(doc).columns[0]!.cards.find((c) => c.title === 'Posters')!;
    expect(back.id).toBe(posters);
    expect(back.checklist.map((i) => i.text)).toEqual(['Ask the print shop']);
    expect(cardDescription(doc, posters).toString()).toContain('A3, 40 copies');
  });

  it('restores a description and checklist to how they were', () => {
    const { doc, todo } = board();
    const card = addCard(doc, todo, { title: 'Posters' });
    const item = addCheckItem(doc, card, 'Ask the print shop');
    const text = cardDescription(doc, card);
    text.insert(0, [new Y.XmlText('A3')]);
    const saved = Y.encodeStateAsUpdate(doc);
    (text.get(0) as Y.XmlText).insert(2, ', 40 copies');
    updateCheckItem(doc, item, { done: true, text: 'Call the print shop' });

    restoreVersion(doc, saved);
    expect(text.toString()).toBe('A3');
    expect(readBoard(doc).columns[0]!.cards[0]!.checklist).toMatchObject([{ text: 'Ask the print shop', done: false }]);
  });

  it('a restore is an ordinary edit: another device merges it and keeps what it did offline', () => {
    const { doc, todo } = board();
    addCard(doc, todo, { title: 'Book the hall' });
    const saved = Y.encodeStateAsUpdate(doc);
    addCard(doc, todo, { title: 'Mistake' });
    const phone = forkBoard(doc);

    // The phone goes offline and adds a card; meanwhile the board is restored.
    addCard(phone, todo, { title: 'Phone card' });
    restoreVersion(doc, saved);
    mergeInto(doc, phone);
    mergeInto(phone, doc);

    expect(titles(doc)).toEqual(titles(phone));
    expect(readBoard(doc).columns[0]!.cards.map((c) => c.title).sort()).toEqual(['Book the hall', 'Phone card']);
  });

  it('restoring the version you are on changes nothing', () => {
    const { doc, todo } = board();
    addCard(doc, todo, { title: 'Book the hall' });
    const saved = Y.encodeStateAsUpdate(doc);
    const vector = Y.encodeStateVector(doc);
    restoreVersion(doc, saved);
    expect(Y.encodeStateVector(doc)).toEqual(vector);
  });

  it('can restore twice: back to the past, then back to before the restore', () => {
    const { doc, todo } = board();
    addCard(doc, todo, { title: 'Old' });
    const past = Y.encodeStateAsUpdate(doc);
    addCard(doc, todo, { title: 'New' });
    const present = Y.encodeStateAsUpdate(doc);
    const now = titles(doc);
    restoreVersion(doc, past);
    expect(titles(doc)).toEqual(['To do: Old', 'Doing: ', 'Done: ']);
    restoreVersion(doc, present);
    expect(titles(doc)).toEqual(now);
  });
});
