import type React from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { customColorHex, isCustomColorId, parseColorInput } from '../utils/customColor';

interface CustomColorFieldProps {
  /** The side's current color id: a palette id, 'default', or a custom hex id. */
  value: string;
  /** Called with a custom color id once the reader settles on a color. */
  onCommit: (colorId: string) => void;
  /** Where the color well opens when no custom color is set yet: the color on screen. */
  seed?: string;
}

const toHex6 = (color: string | undefined): string => {
  if (!color) return '#6b7280';
  const id = parseColorInput(color);
  return id ? `#${id}` : '#6b7280';
};

/**
 * The last row of every team color palette: any color at all, picked from the
 * system's color picker (palette and eyedropper) or typed as hex or rgb().
 *
 * Commits only once a choice is made — the picker closing, Enter, or leaving
 * the text box — not on every drag through the picker, which would redraw
 * every chart on the page at each step.
 */
const CustomColorField: React.FC<CustomColorFieldProps> = ({ value, onCommit, seed }) => {
  const isCustom = isCustomColorId(value);
  const current = isCustom ? customColorHex(value) : toHex6(seed);
  const [draft, setDraft] = useState(current);
  const [text, setText] = useState(isCustom ? current : '');
  const [invalid, setInvalid] = useState(false);
  const wellRef = useRef<HTMLInputElement>(null);
  const textId = useId();

  useEffect(() => {
    setDraft(current);
    setText(isCustom ? current : '');
    setInvalid(false);
  }, [current, isCustom]);

  // React's onChange is the native `input` event (every drag step); the
  // native `change` fires once, when the picker closes on a color.
  const onCommitRef = useRef(onCommit);
  useEffect(() => {
    onCommitRef.current = onCommit;
  });
  useEffect(() => {
    const well = wellRef.current;
    if (!well) return;
    const commit = () => {
      const id = parseColorInput(well.value);
      if (id) onCommitRef.current(id);
    };
    well.addEventListener('change', commit);
    return () => well.removeEventListener('change', commit);
  }, []);

  const commitText = () => {
    if (!text.trim()) {
      setInvalid(false);
      return;
    }
    const id = parseColorInput(text);
    if (!id) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    if (id !== value) onCommit(id);
  };

  return (
    <div className="mt-2 border-t border-neutral-200 pt-2">
      <label htmlFor={textId} className="mb-1 block text-xs font-medium text-neutral-600">
        Custom color
      </label>
      <div className="flex items-center gap-1.5">
        <label
          className={`relative block h-7 w-7 flex-shrink-0 cursor-pointer overflow-hidden rounded border-2 transition-all ${
            isCustom ? 'scale-110 border-neutral-900' : 'border-neutral-200 hover:border-neutral-400'
          }`}
          title="Pick any color"
          // Before a custom color is set, a color wheel says what this is.
          style={{
            background: isCustom
              ? draft
              : 'conic-gradient(#ef4444, #f59e0b, #eab308, #22c55e, #06b6d4, #3b82f6, #a855f7, #ec4899, #ef4444)',
          }}
        >
          <input
            ref={wellRef}
            type="color"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            aria-label="Pick any color"
          />
          {isCustom && (
            <span className="absolute inset-0 flex items-center justify-center">
              <span className="h-2 w-2 rounded-full border border-neutral-900 bg-white" />
            </span>
          )}
        </label>
        <input
          id={textId}
          type="text"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (invalid) setInvalid(false);
          }}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitText();
            }
          }}
          placeholder="#1a6b3c"
          spellCheck={false}
          autoComplete="off"
          aria-invalid={invalid}
          className={`h-7 min-w-0 flex-1 rounded border bg-white px-2 font-mono text-xs text-ink focus:outline-none ${
            invalid ? 'border-red-500' : 'border-neutral-300 focus:border-accent'
          }`}
        />
      </div>
      {invalid && <p className="mt-1 text-xs text-red-700">Use hex (#1a6b3c) or rgb(26, 107, 60).</p>}
    </div>
  );
};

export default CustomColorField;
