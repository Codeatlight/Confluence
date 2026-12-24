import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';

import {
  BoardError,
  addCard,
  addCheckItem,
  addColumn,
  cardDescription,
  deleteCheckItem,
  descriptionName,
  moveCheckItem,
  updateCheckItem,
  addLabel,
  addMember,
  createBoardDoc,
  deleteCard,
  deleteColumn,
  diffBoards,
  encodeSaved,
  forkBoard,
  initBoard,
  mergeInto,
  moveCard,
  moveColumn,
  onLocalChange,
  readBoard,
  renameColumn,
  restoreColumn,
  setBoardTitle,
  stillPending,
  toggleLabel,
  updateCard,
} from './index';

/** Both directions of a sync, as two devices meeting would do. */
function meet(a: Y.Doc, b: Y.Doc) {
  mergeInto(b, a);
  mergeInto(a, b);
}

function board(columns = ['To do', 'Doing', 'Done']) {
  const doc = createBoardDoc();
  initBoard(doc, { title: 'Spring fest', columns });
  const ids = readBoard(doc).columns.map((c) => c.id);
  return { doc, ids };
}

const titles = (doc: Y.Doc, column = 0) => readBoard(doc).columns[column]!.cards.map((c) => c.title);

describe('a board on one device', () => {
  it('starts with its columns in order', () => {
    const { doc } = board();
    const view = readBoard(doc);
    expect(view.title).toBe('Spring fest');
    expect(view.accent).toBe('river');
    expect(view.columns.map((c) => c.name)).toEqual(['To do', 'Doing', 'Done']);
  });

  it('setting it up twice changes nothing', () => {
    const { doc } = board();
    initBoard(doc, { title: 'Other', columns: ['A'] });
    expect(readBoard(doc).columns).toHaveLength(3);
    expect(readBoard(doc).title).toBe('Spring fest');
  });

  it('adds cards at the end or at a chosen slot', () => {
    const { doc, ids } = board();
    addCard(doc, ids[0]!, { title: 'Book the auditorium' });
    addCard(doc, ids[0]!, { title: 'Sponsor deck' });
    addCard(doc, ids[0]!, { title: 'Volunteer form' }, 1);
    addCard(doc, ids[0]!, { title: 'Budget sheet' }, 0);
    expect(titles(doc)).toEqual(['Budget sheet', 'Book the auditorium', 'Volunteer form', 'Sponsor deck']);
  });

  it('moves cards within and between columns', () => {
    const { doc, ids } = board();
    const a = addCard(doc, ids[0]!, { title: 'A' });
    addCard(doc, ids[0]!, { title: 'B' });
    addCard(doc, ids[0]!, { title: 'C' });
    moveCard(doc, a, ids[0]!, 3);
    expect(titles(doc)).toEqual(['B', 'C', 'A']);
    moveCard(doc, a, ids[1]!, 0);
    expect(titles(doc)).toEqual(['B', 'C']);
    expect(titles(doc, 1)).toEqual(['A']);
  });

  it('moves, renames and removes columns', () => {
    const { doc, ids } = board();
    const review = addColumn(doc, 'Review', 2);
    expect(readBoard(doc).columns.map((c) => c.name)).toEqual(['To do', 'Doing', 'Review', 'Done']);
    moveColumn(doc, ids[2]!, 0);
    renameColumn(doc, review, 'In review');
    expect(readBoard(doc).columns.map((c) => c.name)).toEqual(['Done', 'To do', 'Doing', 'In review']);
    deleteColumn(doc, review);
    expect(readBoard(doc).columns.map((c) => c.name)).toEqual(['Done', 'To do', 'Doing']);
    expect(readBoard(doc).archived.map((c) => c.name)).toEqual(['In review']);
  });

  it('edits labels, people and due dates', () => {
    const { doc, ids } = board();
    const riya = addMember(doc, 'Riya Sharma', 200);
    const urgent = addLabel(doc, 'Urgent', 'red');
    const card = addCard(doc, ids[0]!, { title: 'Book the auditorium' });
    toggleLabel(doc, card, urgent);
    updateCard(doc, card, { assignee: riya, due: '2027-03-14' });
    expect(readBoard(doc).columns[0]!.cards[0]).toMatchObject({ labels: [urgent], assignee: riya, due: '2027-03-14' });
    toggleLabel(doc, card, urgent);
    expect(readBoard(doc).columns[0]!.cards[0]!.labels).toEqual([]);
  });

  it('refuses empty names, bad dates and cards that are gone', () => {
    const { doc, ids } = board();
    expect(() => addCard(doc, ids[0]!, { title: '   ' })).toThrow(BoardError);
    const card = addCard(doc, ids[0]!, { title: 'Ok' });
    expect(() => updateCard(doc, card, { due: '14/03/2027' })).toThrow(/YYYY-MM-DD/);
    deleteCard(doc, card);
    expect(() => moveCard(doc, card, ids[1]!, 0)).toThrow(/no longer exists/);
  });

  it('tidies whitespace and cuts long titles', () => {
    const { doc, ids } = board();
    addCard(doc, ids[0]!, { title: `  Book   the\nauditorium ${'x'.repeat(300)}` });
    const title = titles(doc)[0]!;
    expect(title.startsWith('Book the auditorium x')).toBe(true);
    expect(title).toHaveLength(200);
  });
});

describe('two copies edited apart, then merged', () => {
  it('both people adding cards keep both cards, in the same order everywhere', () => {
    const { doc: a, ids } = board();
    const b = forkBoard(a);
    addCard(a, ids[0]!, { title: 'From laptop' });
    addCard(b, ids[0]!, { title: 'From phone' });
    meet(a, b);
    expect(titles(a)).toHaveLength(2);
    expect(titles(a)).toEqual(titles(b));
  });

  it('the same card moved to two places ends up in one, never duplicated', () => {
    const { doc: a, ids } = board();
    const card = addCard(a, ids[0]!, { title: 'Sponsor deck' });
    const b = forkBoard(a);
    moveCard(a, card, ids[1]!, 0);
    moveCard(b, card, ids[2]!, 0);
    meet(a, b);
    const view = readBoard(a);
    const everywhere = view.columns.flatMap((c) => c.cards).filter((c) => c.id === card);
    expect(everywhere).toHaveLength(1);
    expect(readBoard(b)).toEqual(view);
  });

  it('one person renames a card while the other moves it: both changes stay', () => {
    const { doc: a, ids } = board();
    const card = addCard(a, ids[0]!, { title: 'Sponsor deck' });
    const b = forkBoard(a);
    updateCard(a, card, { title: 'Sponsor deck v2' });
    moveCard(b, card, ids[1]!, 0);
    meet(a, b);
    expect(readBoard(a).columns[1]!.cards[0]!.title).toBe('Sponsor deck v2');
  });

  it('two different labels added offline are both kept', () => {
    const { doc: a, ids } = board();
    const card = addCard(a, ids[0]!, { title: 'Stage lights' });
    const urgent = addLabel(a, 'Urgent', 'red');
    const money = addLabel(a, 'Needs budget', 'amber');
    const b = forkBoard(a);
    toggleLabel(a, card, urgent);
    toggleLabel(b, card, money);
    meet(a, b);
    expect(readBoard(a).columns[0]!.cards[0]!.labels).toEqual([urgent, money].sort());
  });

  it('a card added to a column someone else removed is kept and comes back with it', () => {
    const { doc: a, ids } = board();
    addCard(a, ids[1]!, { title: 'Already here' });
    const b = forkBoard(a);
    deleteColumn(a, ids[1]!);
    addCard(b, ids[1]!, { title: 'Added on the bus' });
    meet(a, b);

    const archived = readBoard(a).archived;
    expect(archived).toHaveLength(1);
    expect(archived[0]!.cards.map((c) => c.title).sort()).toEqual(['Added on the bus', 'Already here']);

    restoreColumn(a, ids[1]!);
    expect(readBoard(a).columns.at(-1)!.cards.map((c) => c.title).sort()).toEqual(['Added on the bus', 'Already here']);
  });

  it('a card can still be placed between two that got the same position offline', () => {
    const { doc: a, ids } = board();
    const first = addCard(a, ids[0]!, { title: 'First' });
    const b = forkBoard(a);
    addCard(a, ids[0]!, { title: 'Laptop' });
    addCard(b, ids[0]!, { title: 'Phone' });
    meet(a, b);
    const [, x, y] = readBoard(a).columns[0]!.cards;
    expect(x!.position).toBe(y!.position);

    addCard(a, ids[0]!, { title: 'Between' }, 2);
    expect(titles(a)).toEqual(['First', x!.title, 'Between', y!.title]);
    expect(readBoard(a).columns[0]!.cards[0]!.id).toBe(first);
  });

  it('many random edits on three copies, merged in any order, give identical boards', () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    for (let round = 0; round < 30; round++) {
      const { doc: origin } = board(['A', 'B', 'C']);
      const copies = [origin, forkBoard(origin), forkBoard(origin)];
      for (let step = 0; step < 40; step++) {
        const doc = copies[rand(3)]!;
        const view = readBoard(doc);
        const columns = view.columns;
        const cards = columns.flatMap((c) => c.cards);
        const op = rand(7);
        try {
          if (op <= 1 || cards.length === 0) addCard(doc, columns[rand(columns.length)]!.id, { title: `c${round}-${step}` }, rand(4));
          else if (op === 2) moveCard(doc, cards[rand(cards.length)]!.id, columns[rand(columns.length)]!.id, rand(5));
          else if (op === 3) updateCard(doc, cards[rand(cards.length)]!.id, { title: `t${step}` });
          else if (op === 4) deleteCard(doc, cards[rand(cards.length)]!.id);
          else if (op === 5 && columns.length > 1) moveColumn(doc, columns[rand(columns.length)]!.id, rand(4));
          else if (op === 6) addColumn(doc, `col${step}`, rand(4));
        } catch (err) {
          if (!(err instanceof BoardError)) throw err;
        }
        if (rand(5) === 0) meet(copies[rand(3)]!, copies[rand(3)]!);
      }
      // Merge in a random order until everyone has seen everything.
      const order = [0, 1, 2].sort(() => rand(3) - 1);
      meet(copies[order[0]!]!, copies[order[1]!]!);
      meet(copies[order[1]!]!, copies[order[2]!]!);
      meet(copies[order[0]!]!, copies[order[2]!]!);
      const expected = readBoard(copies[0]!);
      expect(readBoard(copies[1]!)).toEqual(expected);
      expect(readBoard(copies[2]!)).toEqual(expected);
      const ids = expected.columns.flatMap((c) => c.cards.map((card) => card.id));
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

describe('undo', () => {
  it('takes back only your own edits, never the ones that merged in', () => {
    const { doc: a, ids } = board();
    const b = forkBoard(a);
    const undo = new Y.UndoManager([a.getMap('cards'), a.getMap('columns'), a.getMap('meta')], { captureTimeout: 0 });
    addCard(a, ids[0]!, { title: 'Mine' });
    addCard(b, ids[0]!, { title: 'Theirs' });
    mergeInto(a, b);
    undo.undo();
    expect(titles(a)).toEqual(['Theirs']);
    undo.redo();
    expect(titles(a).sort()).toEqual(['Mine', 'Theirs']);
  });
});

describe('what changed', () => {
  it('describes a merge in plain terms', () => {
    const { doc, ids } = board();
    const card = addCard(doc, ids[0]!, { title: 'Sponsor deck' });
    const gone = addCard(doc, ids[0]!, { title: 'Old idea' });
    const before = readBoard(doc);
    setBoardTitle(doc, 'Spring fest 2027');
    moveCard(doc, card, ids[1]!, 0);
    updateCard(doc, card, { title: 'Sponsor deck v2' });
    deleteCard(doc, gone);
    renameColumn(doc, ids[2]!, 'Shipped');
    addCard(doc, ids[2]!, { title: 'Posters' });

    expect(diffBoards(before, readBoard(doc))).toEqual([
      { kind: 'title', from: 'Spring fest', to: 'Spring fest 2027' },
      { kind: 'column-renamed', columnId: ids[2], from: 'Done', to: 'Shipped' },
      { kind: 'card-moved', cardId: card, title: 'Sponsor deck v2', from: 'To do', to: 'Doing' },
      { kind: 'card-renamed', cardId: card, from: 'Sponsor deck', to: 'Sponsor deck v2' },
      { kind: 'card-added', cardId: expect.any(String), title: 'Posters', column: 'Shipped' },
      { kind: 'card-removed', cardId: gone, title: 'Old idea', column: 'To do' },
    ]);
  });

  it('nothing changed means no changes', () => {
    const { doc } = board();
    expect(diffBoards(readBoard(doc), readBoard(doc))).toEqual([]);
  });
});

describe('changes waiting for the server', () => {
  it('an edit stays pending until a saved snapshot contains it, deletions included', () => {
    const { doc: server, ids } = board();
    const device = createBoardDoc();
    mergeInto(device, server);

    const pending: Uint8Array[] = [];
    onLocalChange(device, (u) => pending.push(u));
    const card = addCard(device, ids[0]!, { title: 'Offline card' });
    deleteCard(device, card);
    expect(pending).toHaveLength(2);
    // Arriving from elsewhere is not a local edit.
    mergeInto(device, server);
    expect(pending).toHaveLength(2);

    expect(stillPending(pending, encodeSaved(server))).toHaveLength(2);

    // The server receives only the add: the deletion is still waiting.
    Y.applyUpdate(server, pending[0]!);
    expect(stillPending(pending, encodeSaved(server))).toHaveLength(1);

    Y.applyUpdate(server, pending[1]!);
    expect(stillPending(pending, encodeSaved(server))).toHaveLength(0);
  });
});

/** Types a paragraph into a card's description, as the editor would. */
function writeParagraph(doc: Y.Doc, cardId: string, text: string) {
  const fragment = cardDescription(doc, cardId);
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.insert(0, [new Y.XmlText(text)]);
  fragment.insert(fragment.length, [paragraph]);
}

const descriptionText = (doc: Y.Doc, cardId: string) =>
  cardDescription(doc, cardId)
    .toArray()
    .map((p) => (p as Y.XmlElement).toArray().map((t) => (t as Y.XmlText).toString()).join(''));

describe('card details', () => {
  it('a checklist keeps its order, ticks and renames items, and moves them', () => {
    const { doc, ids } = board();
    const card = addCard(doc, ids[0]!, { title: 'Book the hall' });
    const call = addCheckItem(doc, card, 'Call the estate office');
    const pay = addCheckItem(doc, card, 'Pay the deposit');
    addCheckItem(doc, card, 'Collect the keys', 0);
    const items = () => readBoard(doc).columns[0]!.cards[0]!.checklist;
    expect(items().map((i) => i.text)).toEqual(['Collect the keys', 'Call the estate office', 'Pay the deposit']);

    updateCheckItem(doc, call, { done: true });
    updateCheckItem(doc, pay, { text: '  Pay the   deposit (₹5,000) ' });
    moveCheckItem(doc, pay, 0);
    expect(items().map((i) => [i.text, i.done])).toEqual([
      ['Pay the deposit (₹5,000)', false],
      ['Collect the keys', false],
      ['Call the estate office', true],
    ]);
    deleteCheckItem(doc, call);
    expect(items()).toHaveLength(2);
    expect(() => addCheckItem(doc, card, '   ')).toThrow(BoardError);
  });

  it('two devices editing one checklist offline keep every change', () => {
    const { doc: a, ids } = board();
    const card = addCard(a, ids[0]!, { title: 'Book the hall' });
    const first = addCheckItem(a, card, 'Call the estate office');
    const b = forkBoard(a);

    updateCheckItem(a, first, { done: true });
    addCheckItem(a, card, 'Pay the deposit');
    updateCheckItem(b, first, { text: 'Call the estate office before noon' });
    addCheckItem(b, card, 'Collect the keys');
    meet(a, b);

    const view = (doc: Y.Doc) => readBoard(doc).columns[0]!.cards[0]!.checklist.map((i) => [i.text, i.done]);
    expect(view(a)).toEqual(view(b));
    expect(view(a)).toContainEqual(['Call the estate office before noon', true]);
    expect(view(a).map(([text]) => text)).toEqual(expect.arrayContaining(['Pay the deposit', 'Collect the keys']));
  });

  it('two devices starting the same description offline share one text, with both edits', () => {
    const { doc: a, ids } = board();
    const card = addCard(a, ids[0]!, { title: 'Book the hall' });
    const b = forkBoard(a);
    writeParagraph(a, card, 'Main auditorium, 400 seats.');
    writeParagraph(b, card, 'Ask about the projector.');
    meet(a, b);
    expect(descriptionText(a, card)).toEqual(descriptionText(b, card));
    expect(descriptionText(a, card).sort()).toEqual(['Ask about the projector.', 'Main auditorium, 400 seats.']);
    expect(readBoard(a).columns[0]!.cards[0]!.hasDescription).toBe(true);
  });

  it('reading a board adds no description, and an empty paragraph counts as none', () => {
    const { doc, ids } = board();
    const card = addCard(doc, ids[0]!, { title: 'Book the hall' });
    expect(readBoard(doc).columns[0]!.cards[0]!.hasDescription).toBe(false);
    expect(doc.share.has(descriptionName(card))).toBe(false);
    cardDescription(doc, card).insert(0, [new Y.XmlElement('paragraph')]);
    expect(readBoard(doc).columns[0]!.cards[0]!.hasDescription).toBe(false);
  });

  it('deleting a card takes its checklist with it, and undo brings both back', () => {
    const { doc, ids } = board();
    const card = addCard(doc, ids[0]!, { title: 'Book the hall' });
    addCheckItem(doc, card, 'Call the estate office');
    const undo = new Y.UndoManager([doc.getMap('cards'), doc.getMap('checklist')], { captureTimeout: 0 });
    deleteCard(doc, card);
    expect(doc.getMap('checklist').size).toBe(0);
    undo.undo();
    expect(readBoard(doc).columns[0]!.cards[0]!.checklist.map((i) => i.text)).toEqual(['Call the estate office']);
  });
});
