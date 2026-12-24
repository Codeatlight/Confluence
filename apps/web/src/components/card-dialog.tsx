'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import type { Awareness } from 'y-protocols/awareness';
import type * as Y from 'yjs';

import { BoardError, addCard, deleteCard, moveCard, toggleLabel, updateCard, type BoardView } from '@confluence/board';

import { Checklist } from './checklist';
import { Close, Trash } from './icons';

/**
 * The editor is loaded when a card is first opened, not with the board. The service worker keeps
 * it on the device, so offline too. If it still can't load, the rest of the card works.
 */
const DescriptionEditor = dynamic(() => import('./description-editor').catch(() => EditorMissing), {
  ssr: false,
  loading: () => <div className="description description-loading" aria-hidden="true" />,
});

function EditorMissing() {
  return (
    <p className="hint" role="status">
      The description could not load. Reload the page once you’re online to read and change it.
    </p>
  );
}

/**
 * Card details. Every change saves as it is made (one save model: a quiet "Saved" stamp), so
 * there is no Save button to forget. In create mode nothing is written until "Add card".
 */
export function CardDialog({
  doc,
  view,
  cardId,
  create,
  onClose,
  onDeleted,
  readOnly = false,
  alsoHere = [],
  awareness = null,
  announce = () => {},
}: {
  doc: Y.Doc;
  view: BoardView;
  cardId: string | null;
  create: boolean;
  onClose: () => void;
  onDeleted: (title: string) => void;
  /** View-only access: every field is shown but disabled. */
  readOnly?: boolean;
  /** Other people who have this card open right now. */
  alsoHere?: string[];
  /** Presence, for other people's carets in the description. */
  awareness?: Awareness | null;
  announce?: (message: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState({ title: '', columnId: view.columns[0]?.id ?? '', labels: [] as string[], assignee: '', due: '' });

  const columnOf = (id: string) => view.columns.find((c) => c.cards.some((card) => card.id === id));
  const column = cardId ? columnOf(cardId) : undefined;
  const card = cardId ? column?.cards.find((c) => c.id === cardId) : undefined;
  const open = create || Boolean(card);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setSaved(false);
      setError(null);
      if (create) setDraft({ title: '', columnId: view.columns[0]?.id ?? '', labels: [], assignee: '', due: '' });
      dialog.showModal();
    } else if (!open && dialog.open) dialog.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, create, cardId]);

  // The card was removed while open (by undo, or a merge): close quietly.
  useEffect(() => {
    if (cardId && !card && !create) onClose();
  }, [cardId, card, create, onClose]);

  const save = (fn: () => void) => {
    try {
      fn();
      setError(null);
      setSaved(true);
    } catch (err) {
      if (err instanceof BoardError) setError(err.message);
      else throw err;
    }
  };

  const values = create
    ? draft
    : { title: card?.title ?? '', columnId: column?.id ?? '', labels: card?.labels ?? [], assignee: card?.assignee ?? '', due: card?.due ?? '' };

  return (
    <dialog
      ref={ref}
      className={create ? 'panel' : 'panel panel-wide'}
      aria-labelledby="card-dialog-title"
      onClose={onClose}
      onClick={(e) => {
        // A click on the backdrop (the dialog element itself, outside its box) closes it.
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
    >
      {open && (
        <form
          method="dialog"
          onSubmit={(e) => {
            if (!create) return;
            e.preventDefault();
            save(() => {
              const id = addCard(doc, draft.columnId, { title: draft.title, labels: draft.labels, assignee: draft.assignee || null, due: draft.due || null });
              if (id) ref.current?.close();
            });
          }}
        >
          <div className="panel-head">
            <h2 id="card-dialog-title">{create ? 'New card' : readOnly ? 'Card (view only)' : 'Card'}</h2>
            <button className="icon-btn" type="button" aria-label="Close" onClick={() => ref.current?.close()}>
              <Close />
            </button>
          </div>
          {!create && alsoHere.length > 0 && (
            <p className="also-here" role="status">
              {listNames(alsoHere)} {alsoHere.length === 1 ? 'has' : 'have'} this card open too.
              {!readOnly && ' The description and checklist merge as you both type; for the other fields, the later change wins.'}
            </p>
          )}
          <fieldset className="panel-body" disabled={readOnly}>
            <div className="card-main">
            <label className="field">
              <span>Title</span>
              <textarea
                className="input"
                rows={2}
                maxLength={200}
                autoFocus={create}
                key={create ? 'new' : card?.id}
                defaultValue={values.title}
                placeholder="What needs doing…"
                onChange={create ? (e) => setDraft({ ...draft, title: e.target.value }) : undefined}
                onBlur={create ? undefined : (e) => e.target.value !== card?.title && save(() => updateCard(doc, card!.id, { title: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (create) e.currentTarget.form?.requestSubmit();
                    else e.currentTarget.blur();
                  }
                }}
              />
            </label>
            {!create && card && (
              <div className="field">
                <span id="card-description-label">Description</span>
                <DescriptionEditor doc={doc} cardId={card.id} awareness={awareness} readOnly={readOnly} labelledBy="card-description-label" />
              </div>
            )}
            {!create && card && (
              <Checklist doc={doc} cardId={card.id} items={card.checklist} readOnly={readOnly} announce={announce} headingId="card-checklist-label" />
            )}
            </div>
            <div className="card-side">
            <div className="two-up">
              <label className="field">
                <span>Column</span>
                <select
                  className="input"
                  value={values.columnId}
                  onChange={(e) =>
                    create ? setDraft({ ...draft, columnId: e.target.value }) : save(() => moveCard(doc, card!.id, e.target.value, Infinity))
                  }
                >
                  {view.columns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Due</span>
                <input
                  className="input num"
                  type="date"
                  value={values.due}
                  onChange={(e) => (create ? setDraft({ ...draft, due: e.target.value }) : save(() => updateCard(doc, card!.id, { due: e.target.value || null })))}
                />
              </label>
            </div>
            <label className="field">
              <span>Person</span>
              <select
                className="input"
                value={values.assignee}
                onChange={(e) =>
                  create ? setDraft({ ...draft, assignee: e.target.value }) : save(() => updateCard(doc, card!.id, { assignee: e.target.value || null }))
                }
              >
                <option value="">No one yet</option>
                {view.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            {view.labels.length > 0 && (
              <fieldset className="field" style={{ border: 0, margin: 0, padding: 0 }}>
                <legend style={{ fontWeight: 500, marginBottom: 8, padding: 0 }}>Labels</legend>
                <div className="label-picker">
                  {view.labels.map((l) => {
                    const on = values.labels.includes(l.id);
                    return (
                      <button
                        key={l.id}
                        type="button"
                        className="label"
                        data-color={l.color}
                        aria-pressed={on}
                        onClick={() =>
                          create
                            ? setDraft({ ...draft, labels: on ? draft.labels.filter((x) => x !== l.id) : [...draft.labels, l.id] })
                            : save(() => toggleLabel(doc, card!.id, l.id))
                        }
                      >
                        {l.name}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}
            {error && (
              <p role="alert" style={{ margin: 0, color: 'var(--negative)' }}>
                {error}
              </p>
            )}
            </div>
          </fieldset>
          <div className="panel-foot">
            {create ? (
              <>
                <button className="btn btn-primary" type="submit" disabled={!draft.title.trim()}>
                  Add card
                </button>
                <button className="btn btn-ghost" type="button" onClick={() => ref.current?.close()}>
                  Cancel
                </button>
              </>
            ) : readOnly ? (
              <span className="stamp">You can view this board but not change it.</span>
            ) : (
              <>
                <button
                  className="btn btn-danger"
                  type="button"
                  onClick={() => {
                    const title = card!.title;
                    deleteCard(doc, card!.id);
                    ref.current?.close();
                    onDeleted(title);
                  }}
                >
                  <Trash /> Delete card
                </button>
                <span className="stamp" aria-live="polite">
                  {saved ? 'Saved on this device' : ''}
                </span>
              </>
            )}
          </div>
        </form>
      )}
    </dialog>
  );
}

function listNames(names: string[]) {
  const first = names.map((n) => n.split(' ')[0]!);
  return first.length <= 2 ? first.join(' and ') : `${first.slice(0, -1).join(', ')} and ${first.at(-1)}`;
}
