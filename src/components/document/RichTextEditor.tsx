/**
 * M3-04 rich-text memo editor: headings, tables, debounced autosave.
 * Goes read-only once the memo is published (M3-05 immutability).
 */
import { useEffect, useRef, useState } from 'react';

type SaveState = 'idle' | 'saving' | 'saved' | 'unsaved';

interface Props {
  value: string;
  readOnly: boolean;
  onSave: (html: string) => Promise<void>;
}

const AUTOSAVE_DELAY_MS = 800;

export default function RichTextEditor({ value, readOnly, onSave }: Props) {
  const surface = useRef<HTMLDivElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');

  useEffect(() => {
    if (surface.current && surface.current.innerHTML !== value) {
      surface.current.innerHTML = value;
    }
  }, [value]);

  function scheduleSave() {
    if (readOnly) return;
    if (timer.current) clearTimeout(timer.current);
    setSaveState('unsaved');
    timer.current = setTimeout(async () => {
      setSaveState('saving');
      try {
        await onSave(surface.current?.innerHTML ?? '');
        setSaveState('saved');
      } catch {
        setSaveState('unsaved');
      }
    }, AUTOSAVE_DELAY_MS);
  }

  function insert(html: string) {
    if (readOnly || !surface.current) return;
    surface.current.innerHTML += html;
    scheduleSave();
  }

  return (
    <div>
      <div className="editor-toolbar">
        <button
          type="button"
          className="secondary"
          data-t="editor-heading"
          disabled={readOnly}
          onClick={() => insert('<h3>Section heading</h3>')}
        >
          Heading
        </button>
        <button
          type="button"
          className="secondary"
          data-t="editor-table"
          disabled={readOnly}
          onClick={() =>
            insert(
              '<table><thead><tr><th>Metric</th><th>Value</th></tr></thead>' +
                '<tbody><tr><td>EBITDA</td><td>0</td></tr></tbody></table>',
            )
          }
        >
          Table
        </button>
        <span
          data-t="editor-save-status"
          className={`badge ${saveState === 'saved' ? 'ok' : saveState === 'unsaved' ? 'warn' : ''}`}
          style={{ marginLeft: 'auto', alignSelf: 'center' }}
        >
          {saveState === 'saving'
            ? 'Saving...'
            : saveState === 'saved'
              ? 'Saved'
              : saveState === 'unsaved'
                ? 'Unsaved changes'
                : readOnly
                  ? 'Read-only'
                  : 'No changes'}
        </span>
      </div>

      <div
        ref={surface}
        data-t="memo-editor"
        className="editor-surface"
        contentEditable={!readOnly}
        suppressContentEditableWarning
        onInput={scheduleSave}
      />
    </div>
  );
}
