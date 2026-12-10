import type React from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { customColorHex, isCustomColorId, parseColorInput } from '../utils/customColor';

interface CustomColorFieldProps {
  /** The side's current color id: a palette id, 'default', or a custom hex id. */
  value: string;
  /** Applies a custom color id. Called as the reader picks, so the swatch and charts follow. */
  onCommit: (colorId: string) => void;
  /** The reader is finished here (picker closed on a color, or Enter): the palette can close. */
  onDone?: () => void;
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
 * A pick applies while the picker is still open: dragging settles into a
 * commit after a short pause (not at every step, which would redraw every
 * chart on the page each time), and anything still pending is applied the
 * moment the picker closes or the palette around it goes away. Clicking out
 * of the picker never loses the color.
 */
const CustomColorField: React.FC<CustomColorFieldProps> = ({ value, onCommit, onDone, seed }) => {
  const isCustom = isCustomColorId(value);
  const current = isCustom ? customColorHex(value) : toHex6(seed);
  const [draft, setDraft] = useState(current);
  const [text, setText] = useState(isCustom ? current : '');
  const [invalid, setInvalid] = useState(false);
  const wellRef = useRef<HTMLInputElement>(null);
  // A color picked in the well but not yet applied, and its pending timer.
  const pendingRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const textId = useId();
  // Text typed but not yet applied. The palette closes on mousedown outside,
  // which unmounts this field before its text box ever blurs, so unmount
  // applies it too.
  const typedRef = useRef<string | null>(null);

  // Follow the color from outside (another pick, a restored link), but not
  // mid-drag: resetting the well while the picker is open would yank it back
  // to the last applied color under the reader's cursor.
  useEffect(() => {
    if (pendingRef.current !== null) return;
    typedRef.current = null;
    setDraft(current);
    setText(isCustom ? current : '');
    setInvalid(false);
  }, [current, isCustom]);

  const onCommitRef = useRef(onCommit);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onCommitRef.current = onCommit;
    onDoneRef.current = onDone;
  });

  const valueRef = useRef(value);
  valueRef.current = value;
  const flush = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const id = pendingRef.current;
    pendingRef.current = null;
    if (id && id !== valueRef.current) onCommitRef.current(id);
  };

  // React's onChange is the native `input` event: every step of a drag. The
  // native `change` fires once, when the picker closes on a color.
  const onWellInput = (hex: string) => {
    setDraft(hex);
    pendingRef.current = parseColorInput(hex);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(flush, 200);
  };
  useEffect(() => {
    const well = wellRef.current;
    if (!well) return;
    const onClose = () => {
      pendingRef.current = parseColorInput(well.value);
      flush();
      onDoneRef.current?.();
    };
    well.addEventListener('change', onClose);
    return () => {
      well.removeEventListener('change', onClose);
      // The palette closed (a click elsewhere) with a pick still pending,
      // or with a valid color typed but not yet applied.
      flush();
      const typed = typedRef.current ? parseColorInput(typedRef.current) : null;
      typedRef.current = null;
      if (typed && typed !== valueRef.current) onCommitRef.current(typed);
    };
  }, []);

  const commitText = () => {
    typedRef.current = null;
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
            onChange={(e) => onWellInput(e.target.value)}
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
            typedRef.current = e.target.value;
            if (invalid) setInvalid(false);
          }}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitText();
              if (parseColorInput(text)) onDone?.();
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
