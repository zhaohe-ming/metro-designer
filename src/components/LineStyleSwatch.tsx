import React from 'react';
import { LineStrokeStyle } from '../types';
import { getTrackStrokePasses, LINE_STROKE_STYLE_LIST } from '../lib/lineTrackStyle';

interface LineStyleSwatchProps {
  color: string;
  lineStyle?: LineStrokeStyle;
  width?: number;
  height?: number;
  baseWidth?: number;
  isDark?: boolean;
  className?: string;
}

export const LineStyleSwatch: React.FC<LineStyleSwatchProps> = ({
  color,
  lineStyle = 'solid',
  width = 24,
  height = 12,
  baseWidth = 4.2,
  isDark = false,
  className
}) => {
  const passes = getTrackStrokePasses({
    color,
    lineStyle,
    baseWidth,
    isDark,
    surfaceColor: isDark ? '#1e293b' : '#ffffff',
    presetCasingWidth: 0
  });
  const padX = lineStyle === 'solid' || lineStyle === 'suburban-casing' || lineStyle === 'tram-fine' ? 3 : 1;
  const cy = height / 2;

  return (
    <svg
      className={className || 'metro-line-style-swatch'}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
    >
      {passes.map((pass, idx) => (
        <line
          key={idx}
          x1={padX}
          y1={cy}
          x2={width - padX}
          y2={cy}
          stroke={pass.stroke}
          strokeWidth={pass.width}
          strokeDasharray={pass.dash?.join(' ')}
          strokeLinecap={pass.lineCap}
          opacity={pass.opacity}
        />
      ))}
    </svg>
  );
};

interface LineStylePickerProps {
  value: LineStrokeStyle;
  color: string;
  onChange: (next: LineStrokeStyle) => void;
  language?: 'zh-CN' | 'en-US';
  isDark?: boolean;
}

export const LineStylePicker: React.FC<LineStylePickerProps> = ({
  value,
  color,
  onChange,
  language = 'zh-CN',
  isDark = false
}) => {
  const isEn = language === 'en-US';

  return (
    <div
      className="metro-line-style-grid"
      role="radiogroup"
      aria-label={isEn ? 'Track style' : '轨道制式'}
    >
      {LINE_STROKE_STYLE_LIST.map((item) => {
        const active = value === item.id;
        return (
          <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={active}
            title={isEn ? item.hintEn : item.hintZh}
            className={`metro-line-style-option${active ? ' is-active' : ''}`}
            onClick={() => onChange(item.id)}
          >
            <LineStyleSwatch
              color={color || '#2563eb'}
              lineStyle={item.id}
              width={48}
              height={14}
              baseWidth={4.2}
              isDark={isDark}
            />
            <span className="metro-line-style-option__label">
              {isEn ? item.labelEn : item.labelZh}
            </span>
          </button>
        );
      })}
    </div>
  );
};

export default LineStyleSwatch;
