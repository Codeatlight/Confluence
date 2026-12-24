'use client';

import { useRef, useState } from 'react';
import type * as Y from 'yjs';

import { BoardError, LIMITS, addCheckItem, deleteCheckItem, moveCheckItem, updateCheckItem, type CheckItemView } from '@confluence/board';

import { Close, Grip, Plus } from './icons';

/**
 * A card's checklist. Each item is its own entry in the board document, so two people ticking,
 * renaming and adding items at the same time all keep their changes. Items move by dragging the
 * grip, or with Alt+Up and Alt+Down from the item's text.
 */
export function Checklist({
  doc,
  cardId,
  items,
  readOnly,
  announce,
  headingId,
}: {
  doc: Y.Doc;
  cardId: string;
  items: CheckItemView[];
  readOnly: boolean;
  announce: (message: string) => void;
  headingId: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState('');
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const done = items.filter((i) => i.done).length;

  const attempt = (fn: () => void) => {
    try {
      fn();
      setError(null);
      return true;
    } catch (err) {
      if (err instanceof BoardError) setError(err.message);
      else throw err;
      return false;
    }
  };

  const move = (item: CheckItemView, to: number) => {
    const from = items.findIndex((i) => i.id === item.id);
    if (to < 0 || to >= items.length || to === from) return;
    attempt(() => moveCheckItem(doc, item.id, to));
    announce(`Moved “${item.text}” to place ${to + 1} of ${items.length}.`);
    // Keep the keyboard on the item that moved.
    requestAnimationFrame(() => list.current?.querySelector<HTMLInputElement>(`[data-item="${item.id}"] .check-text`)?.focus());
  };

  const add = () => {
    if (!adding.trim()) return;
    if (attempt(() => addCheckItem(doc, cardId, adding))) setAdding('');
  };

  return (
    <section className="checklist" aria-labelledby={headingId}>
      <div className="checklist-head">
        <h3 id={headingId}>Checklist</h3>
        {items.length > 0 && (
          <span className="checklist-count num" aria-live="polite">
            {done} of {items.length} done
          </span>
        )}
      </div>
      {items.length > 0 && (
        <div className="checklist-meter" aria-hidden="true">
          <span style={{ transform: `scaleX(${items.length ? done / items.length : 0})` }} />
        </div>
      )}
      {items.length > 0 && (
        <ul ref={list} className="check-items" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(null)}>
          {items.map((item, index) => (
            <li
              key={item.id}
              data-item={item.id}
              data-done={item.done || undefined}
              data-dragging={dragging === item.id || undefined}
              data-over={over === index && dragging !== item.id ? 'true' : undefined}
              data-flip={`check-${item.id}`}
              draggable={!readOnly}
              onDragStart={(e) => {
                setDragging(item.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', item.text);
              }}
              onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                setOver(index);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const moving = items.find((i) => i.id === dragging);
                if (moving) move(moving, index);
                setDragging(null);
                setOver(null);
              }}
              onDragEnd={() => {
                setDragging(null);
                setOver(null);
              }}
            >
              {!readOnly && (
                <span className="check-grip" aria-hidden="true">
                  <Grip />
                </span>
              )}
              <label className="check-box">
                <input
                  type="checkbox"
                  checked={item.done}
                  disabled={readOnly}
                  onChange={(e) => attempt(() => updateCheckItem(doc, item.id, { done: e.target.checked }))}
                />
                <span className="visually-hidden">{item.text}</span>
              </label>
              <input
                className="check-text"
                key={item.text}
                defaultValue={item.text}
                maxLength={LIMITS.checkItem}
                readOnly={readOnly}
                aria-label={`Checklist item ${index + 1}`}
                onBlur={(e) => {
                  const text = e.target.value;
                  if (text === item.text) return;
                  if (!text.trim()) {
                    attempt(() => deleteCheckItem(doc, item.id));
                    announce(`Removed “${item.text}”.`);
                  } else attempt(() => updateCheckItem(doc, item.id, { text }));
                }}
                onKeyDown={(e) => {
                  if (readOnly) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    // Escape undoes the typing here, and keeps the card open.
                    e.stopPropagation();
                    e.preventDefault();
                    e.currentTarget.value = item.text;
                    e.currentTarget.blur();
                  } else if (e.altKey && e.key === 'ArrowUp') {
                    e.preventDefault();
                    move(item, index - 1);
                  } else if (e.altKey && e.key === 'ArrowDown') {
                    e.preventDefault();
                    move(item, index + 1);
                  }
                }}
              />
              {!readOnly && (
                <button
                  type="button"
                  className="icon-btn check-remove"
                  aria-label={`Remove “${item.text}”`}
                  onClick={() => {
                    attempt(() => deleteCheckItem(doc, item.id));
                    announce(`Removed “${item.text}”.`);
                  }}
                >
                  <Close />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {items.length === 0 && readOnly && <p className="hint">No checklist on this card.</p>}
      {!readOnly && (
        <div className="check-add">
          <Plus />
          <input
            className="check-text"
            value={adding}
            maxLength={LIMITS.checkItem}
            placeholder={items.length ? 'Add an item' : 'Add a first item, like “Call the estate office”'}
            aria-label="Add a checklist item"
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }}
            onBlur={add}
          />
        </div>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
    </section>
  );
}
