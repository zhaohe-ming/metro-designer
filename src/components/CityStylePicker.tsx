import React from 'react';
import { CityStyle } from '../types';
import {
  CITY_STYLE_ORDER,
  CITY_STYLE_PRESETS,
  CityStylePreset,
  resolveLineBadgeVisual
} from '../stylePresets';
import {
  buildCurvedArrowPath,
  computeCapsuleLayout,
  computeHubCapsuleLayout,
  planInterchange
} from '../lib/interchange';

interface CityStylePickerProps {
  value: CityStyle;
  onChange: (next: CityStyle) => void;
  canvasTheme?: 'light' | 'dark';
  language?: 'zh-CN' | 'en-US';
  ariaLabel?: string;
}

const PREVIEW_RED = '#e11d48';
const PREVIEW_BLUE = '#2563eb';

function arcSectorPath(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startDeg: number,
  sweepDeg: number
): string {
  const sRad = (startDeg * Math.PI) / 180;
  const eRad = ((startDeg + sweepDeg) * Math.PI) / 180;
  const largeArc = sweepDeg > 180 ? 1 : 0;
  const ox1 = cx + outerR * Math.cos(sRad);
  const oy1 = cy + outerR * Math.sin(sRad);
  const ox2 = cx + outerR * Math.cos(eRad);
  const oy2 = cy + outerR * Math.sin(eRad);
  const ix2 = cx + innerR * Math.cos(eRad);
  const iy2 = cy + innerR * Math.sin(eRad);
  const ix1 = cx + innerR * Math.cos(sRad);
  const iy1 = cy + innerR * Math.sin(sRad);
  return `M ${ox1.toFixed(2)} ${oy1.toFixed(2)} A ${outerR.toFixed(2)} ${outerR.toFixed(2)} 0 ${largeArc} 1 ${ox2.toFixed(2)} ${oy2.toFixed(2)} L ${ix2.toFixed(2)} ${iy2.toFixed(2)} A ${innerR.toFixed(2)} ${innerR.toFixed(2)} 0 ${largeArc} 0 ${ix1.toFixed(2)} ${iy1.toFixed(2)} Z`;
}

const CityStylePreviewSvg: React.FC<{ preset: CityStylePreset; isDark: boolean }> = ({
  preset,
  isDark
}) => {
  const bg = isDark ? '#0f172a' : '#f8fafc';
  const stationBg = isDark ? '#0f172a' : '#ffffff';
  const darkOutline = isDark ? '#f8fafc' : '#0f172a';
  const lw = Math.max(3.2, preset.lineWidth * 0.78);
  const casingW = preset.lineCasingWidth > 0 ? lw + preset.lineCasingWidth * 2.1 : 0;

  // 水平主线 (y=26, x=12..106) + 交叉斜线 (52,6) -> (52,26) -> (72,44)
  const hPath = 'M 10 26 L 106 26';
  const vPath = 'M 64 5 L 64 26 L 82 44';

  // 普通站位置 (34, 26)，换乘站位置 (64, 26)
  const stX = 33;
  const stY = 26;
  const stR = Math.max(3.2, preset.normalStationRadius * 0.76);
  const stSw = Math.max(1.3, preset.normalStationStrokeWidth * 0.78);

  const icX = 64;
  const icY = 26;
  const icR = Math.max(6.8, preset.interchangeRadius * 0.76);
  const icSw = Math.max(1.5, preset.interchangeStrokeWidth * 0.78);
  const icPlan = planInterchange(preset.interchangeShape, preset.interchangeOuterStroke, [
    PREVIEW_RED,
    PREVIEW_BLUE
  ]);

  const badgeVis = resolveLineBadgeVisual(preset, PREVIEW_RED, {
    fill: isDark ? '#0f172a' : '#ffffff',
    text: isDark ? '#f8fafc' : '#0f172a'
  });
  const badgeW = 20;
  const badgeH = 12;
  const badgeX = 87;
  const badgeY = 8;

  return (
    <svg
      className="metro-style-card__svg"
      viewBox="0 0 116 48"
      width="100%"
      height="48"
      aria-hidden="true"
    >
      <rect x="0" y="0" width="116" height="48" rx="6" fill={bg} />

      {/* 蓝线先绘 */}
      <path
        d={vPath}
        fill="none"
        stroke={PREVIEW_BLUE}
        strokeWidth={lw}
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* 东京立交浅色护边 */}
      {casingW > 0 ? (
        <path
          d={hPath}
          fill="none"
          stroke={bg}
          strokeWidth={casingW}
          strokeLinecap="round"
          opacity="0.94"
        />
      ) : null}

      {/* 红线主干 */}
      <path
        d={hPath}
        fill="none"
        stroke={PREVIEW_RED}
        strokeWidth={lw}
        strokeLinecap="round"
      />

      {/* 普通站：按当前 preset.stationShape 绘制 */}
      {preset.stationShape === 'pill' ? (
        <rect
          x={stX - stR * 0.58}
          y={stY - stR * 1.08}
          width={stR * 1.16}
          height={stR * 2.16}
          rx={stR * 0.58}
          fill={stationBg}
          stroke={PREVIEW_RED}
          strokeWidth={stSw}
        />
      ) : preset.stationShape === 'squarePill' ? (
        <rect
          x={stX - stR * 0.96}
          y={stY - stR * 0.96}
          width={stR * 1.92}
          height={stR * 1.92}
          rx={stR * 0.52}
          fill={stationBg}
          stroke={PREVIEW_RED}
          strokeWidth={stSw}
        />
      ) : preset.stationShape === 'tick' ? (
        <line
          x1={stX}
          y1={stY}
          x2={stX}
          y2={stY - stR * 1.9}
          stroke={PREVIEW_RED}
          strokeWidth={Math.max(stSw, stR * 0.6)}
          strokeLinecap="butt"
        />
      ) : preset.stationShape === 'ring' ? (
        <circle cx={stX} cy={stY} r={stR} fill={stationBg} stroke={PREVIEW_RED} strokeWidth={stSw} />
      ) : (
        <circle cx={stX} cy={stY} r={stR} fill={PREVIEW_RED} stroke={stationBg} strokeWidth={stSw} />
      )}

      {/* 换乘枢纽：按当前 preset.interchangeShape 绘制 */}
      {icPlan.shape === 'curvedArrows' ? (
        <g>
          <circle cx={icX} cy={icY} r={icR} fill={stationBg} stroke={darkOutline} strokeWidth={icSw} />
          {icPlan.curvedArrows.map((arrow, idx) => (
            <path
              key={idx}
              d={buildCurvedArrowPath(icX, icY, icR * 0.42, icR * 0.72, arrow)}
              fill={arrow.color}
            />
          ))}
        </g>
      ) : icPlan.shape === 'lineColorArcs' ? (
        <g>
          <circle cx={icX} cy={icY} r={icR} fill={stationBg} />
          {icPlan.sectors.map((sec, idx) => (
            <path
              key={idx}
              d={arcSectorPath(icX, icY, Math.max(0, icR - icSw), icR, sec.startDeg, sec.sweepDeg)}
              fill={sec.color}
            />
          ))}
        </g>
      ) : icPlan.shape === 'capsule' ? (
        (() => {
          const cap = computeCapsuleLayout(icR, icPlan.colors);
          return (
            <g>
              <rect
                x={icX - cap.width / 2}
                y={icY - cap.height / 2}
                width={cap.width}
                height={cap.height}
                rx={cap.cornerRadius}
                fill={stationBg}
                stroke={darkOutline}
                strokeWidth={icSw}
              />
              {cap.dots.map((dot, idx) => (
                <circle key={idx} cx={icX + dot.cx} cy={icY} r={cap.dotRadius} fill={dot.color} />
              ))}
            </g>
          );
        })()
      ) : icPlan.shape === 'hubCapsule' ? (
        (() => {
          const hub = computeHubCapsuleLayout(icR, icPlan.colors);
          return (
            <g>
              <rect
                x={icX - hub.width / 2}
                y={icY - hub.height / 2}
                width={hub.width}
                height={hub.height}
                rx={hub.cornerRadius}
                fill={stationBg}
                stroke={darkOutline}
                strokeWidth={icSw}
              />
              {hub.bars.map((bar, idx) => (
                <rect
                  key={idx}
                  x={icX + bar.x}
                  y={icY + bar.y}
                  width={hub.barWidth}
                  height={hub.barHeight}
                  rx={hub.barRadius}
                  fill={bar.color}
                />
              ))}
            </g>
          );
        })()
      ) : icPlan.shape === 'beckRing' ? (
        <circle cx={icX} cy={icY} r={icR} fill={stationBg} stroke={darkOutline} strokeWidth={icSw} />
      ) : (
        <g>
          <circle cx={icX} cy={icY} r={icR} fill={stationBg} stroke={darkOutline} strokeWidth={icSw} />
          <circle
            cx={icX}
            cy={icY}
            r={Math.max(2.5, preset.interchangeInnerRadius * 0.76)}
            fill="none"
            stroke={darkOutline}
            strokeWidth={icSw * 0.5}
          />
        </g>
      )}

      {/* 右上角迷你线路徽标 */}
      <g>
        <rect
          x={badgeX}
          y={badgeY}
          width={badgeW}
          height={badgeH}
          rx={badgeH * badgeVis.cornerRadiusRatio}
          fill={badgeVis.fill}
          stroke={badgeVis.strokeWidth > 0 ? badgeVis.stroke : undefined}
          strokeWidth={badgeVis.strokeWidth > 0 ? Math.min(1.5, badgeVis.strokeWidth * 0.75) : 0}
        />
        <text
          x={badgeX + badgeW / 2}
          y={badgeY + badgeH / 2 + 2.8}
          textAnchor="middle"
          fontSize="7.5"
          fontWeight="800"
          fill={badgeVis.text}
          fontFamily="-apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif"
        >
          L1
        </text>
      </g>
    </svg>
  );
};

export const CityStylePicker: React.FC<CityStylePickerProps> = ({
  value,
  onChange,
  canvasTheme = 'light',
  language = 'zh-CN',
  ariaLabel
}) => {
  const isDark = canvasTheme === 'dark';
  const isEn = language === 'en-US';

  return (
    <div
      className="metro-style-grid"
      role="radiogroup"
      aria-label={ariaLabel || (isEn ? 'Visual style' : '视觉风格')}
    >
      {CITY_STYLE_ORDER.map((styleId) => {
        const preset = CITY_STYLE_PRESETS[styleId];
        const active = value === styleId;
        return (
          <button
            key={styleId}
            type="button"
            role="radio"
            aria-checked={active}
            className={`metro-style-card${active ? ' is-active' : ''}`}
            onClick={() => {
              if (!active) onChange(styleId);
            }}
          >
            <div className="metro-style-card__preview">
              <CityStylePreviewSvg preset={preset} isDark={isDark} />
            </div>
            <div className="metro-style-card__meta">
              <div className="metro-style-card__title">
                {isEn ? preset.labelEn : preset.label}
              </div>
              <div className="metro-style-card__desc">
                {isEn ? preset.taglineEn : preset.taglineZh}
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
};

export default CityStylePicker;
