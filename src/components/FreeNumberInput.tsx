import { useEffect, useState } from 'react';

interface FreeNumberInputProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  step?: number;
  allowDecimal?: boolean;
  className?: string;
  placeholder?: string;
  ariaLabel?: string;
}

/**
 * String-buffered numeric input so users can clear the field and freely type
 * any number (like "15" or "18") without mid-keystroke clamping snapping "1" to min.
 */
export function FreeNumberInput({
  value,
  onChange,
  min = 1,
  max = 200,
  step,
  allowDecimal = false,
  className = '',
  placeholder,
  ariaLabel,
}: FreeNumberInputProps) {
  const [text, setText] = useState<string>(() => String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setText(String(value));
    }
  }, [value, focused]);

  function clamp(n: number): number {
    const clamped = Math.max(min, Math.min(max, n));
    return allowDecimal ? Math.round(clamped * 100) / 100 : Math.round(clamped);
  }

  function handleChange(raw: string) {
    // Allow clearing and typing digits (and optional dot for decimal fields)
    const cleaned = allowDecimal ? raw.replace(/[^0-9.]/g, '') : raw.replace(/[^0-9]/g, '');
    setText(cleaned);
    if (cleaned === '' || cleaned === '.') return;
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
      onChange(allowDecimal ? Math.round(parsed * 100) / 100 : Math.round(parsed));
    }
  }

  function commit() {
    setFocused(false);
    const parsed = Number(text);
    if (!text.trim() || !Number.isFinite(parsed)) {
      setText(String(value));
      return;
    }
    const next = clamp(parsed);
    setText(String(next));
    onChange(next);
  }

  return (
    <input
      type="text"
      inputMode={allowDecimal ? 'decimal' : 'numeric'}
      value={text}
      placeholder={placeholder}
      aria-label={ariaLabel}
      step={step}
      onFocus={() => setFocused(true)}
      onChange={(e) => handleChange(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        }
      }}
      className={className}
    />
  );
}
