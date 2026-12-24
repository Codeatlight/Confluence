'use client';

import { Extension } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import { Placeholder } from '@tiptap/extensions';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { yCursorPlugin } from '@tiptap/y-tiptap';
import type { Awareness } from 'y-protocols/awareness';
import type * as Y from 'yjs';

import { cardDescription } from '@confluence/board';

import { hueOf, type Presence } from '@/lib/presence';

import { Bold, Italic, ListBullets, ListNumbers } from './icons';

/**
 * The awareness field for the caret in a description. It has to be `cursor`: the plugin reads
 * other people's carets from that field whatever field it is told to write. The board pointer
 * uses `pointer`.
 */
const CARET_FIELD = 'cursor';

/**
 * Other people's carets and selections in this card's description, in their colours. Only
 * people who have this same card open are shown: everyone's presence travels on one socket.
 */
function peerCarets(awareness: Awareness, cardId: string) {
  return Extension.create({
    name: 'peerCarets',
    addProseMirrorPlugins() {
      return [
        yCursorPlugin(
          awareness,
          {
            awarenessStateFilter: (current, other) => {
              if (current === other) return false;
              const state = awareness.getStates().get(other) as Presence | undefined;
              return state?.editing === cardId && Boolean(state.user);
            },
            cursorBuilder: (user) => {
              const { id, name } = user as unknown as { id?: string; name?: string };
              const caret = document.createElement('span');
              caret.className = 'caret';
              caret.style.setProperty('--hue', String(hueOf(id ?? name ?? '')));
              const label = document.createElement('span');
              label.className = 'caret-name';
              label.textContent = (name ?? 'Someone').split(' ')[0]!;
              caret.append(label);
              return caret;
            },
            selectionBuilder: (user) => {
              const { id, name } = user as unknown as { id?: string; name?: string };
              return { class: 'caret-selection', style: `--hue: ${hueOf(id ?? name ?? '')}` };
            },
          },
          CARET_FIELD,
        ),
      ];
    },
  });
}

/**
 * A card's description: rich text that everyone with the card open edits at once, character by
 * character, merged by Yjs. The text lives in the board document (`description:<card id>`), so
 * it is saved on the device, works offline and syncs like everything else. Undo here (Ctrl+Z
 * while typing) undoes only your own typing in this description.
 */
export default function DescriptionEditor({
  doc,
  cardId,
  awareness,
  readOnly,
  labelledBy,
}: {
  doc: Y.Doc;
  cardId: string;
  awareness: Awareness | null;
  readOnly: boolean;
  labelledBy: string;
}) {
  const editor = useEditor(
    {
      immediatelyRender: false,
      editable: !readOnly,
      extensions: [
        // History comes from Yjs (Collaboration), so the editor's own undo is off.
        StarterKit.configure({ undoRedo: false, heading: { levels: [3] }, codeBlock: false, horizontalRule: false, link: { openOnClick: false, autolink: true } }),
        Placeholder.configure({ placeholder: readOnly ? 'No description.' : 'Add the details: where, who to call, what done looks like…' }),
        Collaboration.configure({ fragment: cardDescription(doc, cardId) }),
        ...(awareness ? [peerCarets(awareness, cardId)] : []),
      ],
      editorProps: {
        attributes: {
          class: 'description-text',
          'aria-labelledby': labelledBy,
          'aria-multiline': 'true',
          role: 'textbox',
          ...(readOnly ? { 'aria-readonly': 'true' } : {}),
        },
      },
    },
    [doc, cardId, awareness, readOnly],
  );

  const marks = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      e
        ? { bold: e.isActive('bold'), italic: e.isActive('italic'), bullets: e.isActive('bulletList'), numbers: e.isActive('orderedList') }
        : null,
  });

  return (
    <div className="description" data-readonly={readOnly || undefined}>
      {!readOnly && editor && (
        <div className="description-tools" role="toolbar" aria-label="Formatting">
          <ToolButton label="Bold" keys="Ctrl+B" on={marks?.bold} onClick={() => editor.chain().focus().toggleBold().run()}>
            <Bold />
          </ToolButton>
          <ToolButton label="Italic" keys="Ctrl+I" on={marks?.italic} onClick={() => editor.chain().focus().toggleItalic().run()}>
            <Italic />
          </ToolButton>
          <ToolButton label="Bulleted list" keys="Ctrl+Shift+8" on={marks?.bullets} onClick={() => editor.chain().focus().toggleBulletList().run()}>
            <ListBullets />
          </ToolButton>
          <ToolButton label="Numbered list" keys="Ctrl+Shift+7" on={marks?.numbers} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
            <ListNumbers />
          </ToolButton>
        </div>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}

function ToolButton({ label, keys, on, onClick, children }: { label: string; keys: string; on?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      className="tool-btn"
      aria-label={label}
      title={`${label} (${keys})`}
      aria-pressed={Boolean(on)}
      // Keep the selection in the text while clicking.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
