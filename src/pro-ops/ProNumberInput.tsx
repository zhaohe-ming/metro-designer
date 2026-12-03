import React, { useEffect, useRef, useState } from 'react';

export interface ProNumberInputProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  allowDecimal?: boolean;
  allowZero?: boolean;
  unitSuffix?: string;
  style?: React.CSSProperties;
}

const ProNumberInput: React.FC<ProNumberInputProps> = ({
  value,
  onChange,
  min = 0,
  max = 100000,
  allowDecimal = false,
  allowZero = false,
  unitSuffix,
  style
}) => {
  const [text, setText] = useState<string>(() => String(value));
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setText(String(value));
    }
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let raw = e.target.value.replace(/[^\d.]/g, '');
    if (!allowDecimal) {
      raw = raw.replace(/\./g, '');
    } else {
      const firstDot = raw.indexOf('.');
      if (firstDot >= 0) {
        raw = raw.slice(0, firstDot + 1) + raw.slice(firstDot + 1).replace(/\./g, '');
      }
    }

    if (raw === '' || raw === '.') {
      setText('0');
      if (allowZero) {
        onChange(0);
      }
      return;
    }

    if (text === '0' && raw.length === 2 && !raw.includes('.')) {
      if (raw.startsWith('0') && raw[1] !== '0') {
        raw = raw.slice(1);
      } else if (raw.endsWith('0') && raw[0] !== '0') {
        raw = raw[0];
      }
    } else if (raw.length > 1 && raw.startsWith('0') && raw[1] !== '.') {
      raw = raw.replace(/^0+/, '') || '0';
    }

    setText(raw);
    if (raw.endsWith('.')) return;

    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;

    if (parsed === 0) {
      if (allowZero) onChange(0);
      return;
    }

    const clamped = Math.min(max, Math.max(allowZero ? 0 : min, parsed));
    if (parsed >= (allowZero ? 0 : min)) {
      onChange(clamped);
    }
  };

  const handleBlur = () => {
    focusedRef.current = false;
    const parsed = Number(text);
    const effectiveMin = allowZero ? 0 : min;
    const safe = Number.isFinite(parsed)
      ? Math.min(max, Math.max(effectiveMin, parsed))
      : effectiveMin;
    const rounded = allowDecimal ? Math.round(safe * 100) / 100 : Math.round(safe);
    setText(String(rounded));
    if (rounded !== value) {
      onChange(rounded);
    }
  };

  const inputEl = (
    <input
      type="text"
      inputMode={allowDecimal ? 'decimal' : 'numeric'}
      className="pro-input"
      style={style}
      value={text}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={handleChange}
      onBlur={handleBlur}
    />
  );

  if (!unitSuffix) return inputEl;
  return (
    <div className="pro-input-unit-wrap">
      {inputEl}
      <span className="pro-input-unit-wrap__suffix">{unitSuffix}</span>
    </div>
  );
};

export default ProNumberInput;
