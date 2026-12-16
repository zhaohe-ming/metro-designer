import React, { useMemo, useState } from 'react';
import {
  CloseOutlined,
  DownOutlined,
  SettingOutlined,
  UpOutlined
} from '@ant-design/icons';
import {
  Line as LineType,
  MapLegendLayout,
  MapLegendPosition,
  MapLegendSettings,
  MapSettings,
  Section,
  Station
} from '../../types';
import { getCityStylePreset } from '../../stylePresets';
import { computeMapLegendModel, LegendSymbolKind } from '../../lib/mapLegend';
import { getStationBadgeLabel, STATION_BADGE_MAP } from '../../lib/stationBadges';
import { LineStyleSwatch } from '../LineStyleSwatch';
import StationBadgeIcon from '../StationBadgeIcon';

/** 简约线性图例卡片图标（用于画布右下角 HUD 与右键菜单） */
export const LegendCardIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    style={{ display: 'inline-block', verticalAlign: '-0.15em' }}
  >
    <rect x="2" y="2.5" width="12" height="11" rx="2.2" />
    <line x1="4.8" y1="6" x2="7.4" y2="6" />
    <line x1="9.3" y1="6" x2="11.5" y2="6" />
    <line x1="4.8" y1="8.5" x2="7.4" y2="8.5" />
    <line x1="9.3" y1="8.5" x2="11.5" y2="8.5" />
    <line x1="4.8" y1="11" x2="7.4" y2="11" />
    <line x1="9.3" y1="11" x2="11.5" y2="11" />
  </svg>
);

const LegendSymbolGlyph: React.FC<{
  kind: LegendSymbolKind;
  isDark: boolean;
  stationShape: string;
}> = ({ kind, isDark, stationShape }) => {
  const surface = isDark ? '#0f172a' : '#ffffff';
  const transferStroke = isDark ? '#cbd5e1' : '#475569';
  const muted = isDark ? '#94a3b8' : '#64748b';
  const darkOutline = isDark ? '#f8fafc' : '#0f172a';

  if (kind === 'station') {
    const fill = stationShape === 'dot' ? '#2563eb' : surface;
    const stroke = stationShape === 'dot' ? surface : '#2563eb';
    return (
      <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
        <circle cx="10" cy="7" r="4" fill={fill} stroke={stroke} strokeWidth="1.8" />
      </svg>
    );
  }
  if (kind === 'interchange') {
    return (
      <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
        <circle cx="10" cy="7" r="5.4" fill={surface} stroke={darkOutline} strokeWidth="1.8" />
        <circle cx="10" cy="7" r="2.2" fill="#2563eb" />
      </svg>
    );
  }
  if (kind === 'out-of-station-transfer') {
    return (
      <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
        <line
          x1="2"
          y1="7"
          x2="18"
          y2="7"
          stroke={transferStroke}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeDasharray="3.8 3.2"
        />
      </svg>
    );
  }
  if (kind === 'under-construction') {
    const ucStroke = isDark ? '#cbd5e1' : '#334155';
    return (
      <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
        <line
          x1="2"
          y1="7"
          x2="18"
          y2="7"
          stroke={ucStroke}
          strokeWidth="3.8"
          strokeDasharray="5.5 2.8"
        />
        <line
          x1="2"
          y1="7"
          x2="18"
          y2="7"
          stroke={surface}
          strokeWidth="1.4"
          strokeDasharray="5.5 2.8"
        />
      </svg>
    );
  }
  return (
    <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
      <line
        x1="2"
        y1="7"
        x2="18"
        y2="7"
        stroke={muted}
        strokeWidth="3"
        strokeDasharray="4.5 3.2"
      />
    </svg>
  );
};

export interface MapLegendCardProps {
  lines: LineType[];
  stations: Station[];
  sections?: Section[];
  mapSettings: MapSettings;
  mapName?: string;
  currentLineId: string | null;
  readOnly: boolean;
  isCompact: boolean;
  language: 'zh-CN' | 'en-US';
  onSelectLine?: (lineId: string) => void;
  onUpdateLegend?: (patch: Partial<MapLegendSettings>, recordHistory?: boolean) => void;
}

const POSITION_OPTIONS: Array<{ key: MapLegendPosition; glyph: string; zh: string; en: string }> = [
  { key: 'top-left', glyph: '↖', zh: '左上', en: 'Top Left' },
  { key: 'top-right', glyph: '↗', zh: '右上', en: 'Top Right' },
  { key: 'bottom-left', glyph: '↙', zh: '左下', en: 'Bottom Left' },
  { key: 'bottom-right', glyph: '↘', zh: '右下', en: 'Bottom Right' }
];

const LAYOUT_OPTIONS: Array<{ key: MapLegendLayout; zh: string; en: string }> = [
  { key: 'auto', zh: '自动', en: 'Auto' },
  { key: 'compact', zh: '紧凑', en: 'Compact' },
  { key: 'expanded', zh: '舒展', en: 'Wide' }
];

const MapLegendCard: React.FC<MapLegendCardProps> = ({
  lines,
  stations,
  sections,
  mapSettings,
  mapName,
  currentLineId,
  readOnly,
  isCompact,
  language,
  onSelectLine,
  onUpdateLegend
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const model = useMemo(
    () =>
      computeMapLegendModel({
        lines,
        stations,
        sections,
        mapSettings,
        mapName,
        language
      }),
    [lines, stations, sections, mapSettings, mapName, language]
  );

  const stylePreset = useMemo(() => getCityStylePreset(mapSettings), [mapSettings]);

  if (!model.settings.visible) return null;

  const isEn = model.isEn;
  const effectiveCols = isCompact ? Math.min(2, model.columns) : model.columns;

  return (
    <aside
      className={`metro-legend-card is-${model.settings.position}${model.isDark ? ' is-dark' : ''}${readOnly ? ' is-readonly' : ''}${isCompact ? ' is-compact' : ''}${collapsed ? ' is-collapsed' : ''}`}
      role="region"
      aria-label={isEn ? 'Transit map legend' : '线网图例'}
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div className="metro-legend-card__header">
        <div className="metro-legend-card__heading">
          <div className="metro-legend-card__title" title={model.title}>
            {model.title}
          </div>
          {model.subtitle && !collapsed ? (
            <div className="metro-legend-card__subtitle" title={model.subtitle}>
              {model.subtitle}
            </div>
          ) : null}
        </div>
        <div className="metro-legend-card__actions">
          {!readOnly && onUpdateLegend ? (
            <button
              type="button"
              className={`metro-legend-card__icon-btn${settingsOpen ? ' is-active' : ''}`}
              title={isEn ? 'Legend settings' : '图例设置'}
              aria-label={isEn ? 'Legend settings' : '图例设置'}
              onClick={() => {
                setCollapsed(false);
                setSettingsOpen((v) => !v);
              }}
            >
              <SettingOutlined style={{ fontSize: 12 }} />
            </button>
          ) : null}
          <button
            type="button"
            className="metro-legend-card__icon-btn"
            title={collapsed ? (isEn ? 'Expand legend' : '展开图例') : isEn ? 'Collapse legend' : '收起图例'}
            aria-label={collapsed ? (isEn ? 'Expand legend' : '展开图例') : isEn ? 'Collapse legend' : '收起图例'}
            onClick={() => {
              setCollapsed((v) => !v);
              setSettingsOpen(false);
            }}
          >
            {collapsed ? <DownOutlined style={{ fontSize: 11 }} /> : <UpOutlined style={{ fontSize: 11 }} />}
          </button>
          {!readOnly && onUpdateLegend ? (
            <button
              type="button"
              className="metro-legend-card__icon-btn"
              title={isEn ? 'Hide legend' : '隐藏图例'}
              aria-label={isEn ? 'Hide legend' : '隐藏图例'}
              onClick={() => {
                setSettingsOpen(false);
                onUpdateLegend({ visible: false }, true);
              }}
            >
              <CloseOutlined style={{ fontSize: 11 }} />
            </button>
          ) : null}
        </div>
      </div>

      {!collapsed && settingsOpen && !readOnly && onUpdateLegend ? (
        <div className="metro-legend-card__settings">
          <div className="metro-legend-card__settings-row">
            <span className="metro-legend-card__settings-label">{isEn ? 'Corner' : '停靠角落'}</span>
            <div className="metro-legend-card__chip-group">
              {POSITION_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`metro-legend-card__chip${model.settings.position === opt.key ? ' is-active' : ''}`}
                  title={isEn ? opt.en : opt.zh}
                  onClick={() => onUpdateLegend({ position: opt.key }, true)}
                >
                  {opt.glyph}
                </button>
              ))}
            </div>
          </div>

          <div className="metro-legend-card__settings-row">
            <span className="metro-legend-card__settings-label">{isEn ? 'Layout' : '排布密度'}</span>
            <div className="metro-legend-card__chip-group">
              {LAYOUT_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`metro-legend-card__chip${model.settings.layout === opt.key ? ' is-active' : ''}`}
                  onClick={() => onUpdateLegend({ layout: opt.key }, true)}
                >
                  {isEn ? opt.en : opt.zh}
                </button>
              ))}
            </div>
          </div>

          <div className="metro-legend-card__settings-inputs">
            <input
              type="text"
              className="metro-legend-card__input"
              maxLength={40}
              value={model.settings.title || ''}
              placeholder={isEn ? `Title (auto: ${mapName || 'Transit Network Legend'})` : `自定义标题（默认：${mapName || '线网图例'}）`}
              onChange={(e) => onUpdateLegend({ title: e.target.value }, false)}
            />
            <input
              type="text"
              className="metro-legend-card__input"
              maxLength={64}
              value={model.settings.subtitle || ''}
              placeholder={isEn ? 'Custom subtitle (blank = auto stats)' : '自定义副标题（留空自动显示统计）'}
              onChange={(e) => onUpdateLegend({ subtitle: e.target.value }, false)}
            />
          </div>

          <div className="metro-legend-card__toggles">
            <button
              type="button"
              className={`metro-legend-card__toggle${model.settings.showStats ? ' is-active' : ''}`}
              onClick={() => onUpdateLegend({ showStats: !model.settings.showStats }, true)}
            >
              {isEn ? 'Stats' : '线网统计'}
            </button>
            <button
              type="button"
              className={`metro-legend-card__toggle${model.settings.showSymbols ? ' is-active' : ''}`}
              onClick={() => onUpdateLegend({ showSymbols: !model.settings.showSymbols }, true)}
            >
              {isEn ? 'Symbols' : '符号说明'}
            </button>
            <button
              type="button"
              className={`metro-legend-card__toggle${model.settings.includeInExport ? ' is-active' : ''}`}
              onClick={() => onUpdateLegend({ includeInExport: !model.settings.includeInExport }, true)}
            >
              {isEn ? 'Include in Export' : '导出含图例'}
            </button>
          </div>
        </div>
      ) : null}

      {!collapsed ? (
        <>
          <div className="metro-legend-card__divider" />
          {model.lines.length === 0 ? (
            <div className="metro-legend-card__empty">
              {isEn ? 'Add lines to populate the legend automatically.' : '新建线路后将自动同步生成图例'}
            </div>
          ) : (
            <div
              className={`metro-legend-card__lines cols-${effectiveCols}${model.settings.layout === 'compact' ? ' is-dense' : ''}`}
            >
              {model.lines.map((line) => {
                const isSelected = !readOnly && currentLineId === line.id;
                const clickable = !readOnly && Boolean(onSelectLine);
                return (
                  <button
                    key={line.id}
                    type="button"
                    className={`metro-legend-card__line-item${isSelected ? ' is-active' : ''}${clickable ? '' : ' is-static'}`}
                    onClick={() => {
                      if (clickable) onSelectLine?.(line.id);
                    }}
                    title={
                      line.stationCount > 0
                        ? `${line.name} · ${isEn ? `${line.stationCount} stations` : `${line.stationCount} 站`}`
                        : line.name
                    }
                  >
                    <LineStyleSwatch
                      color={line.color}
                      lineStyle={line.lineStyle}
                      width={24}
                      height={12}
                      baseWidth={4.2}
                      isDark={model.isDark}
                      className="metro-legend-card__swatch"
                    />
                    <span className="metro-legend-card__line-name">{line.name}</span>
                    {model.settings.layout !== 'compact' && line.stationCount > 0 ? (
                      <span className="metro-legend-card__line-count">
                        {isEn ? line.stationCount : `${line.stationCount}站`}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}

          {(model.symbols.length > 0 || model.badges.length > 0) ? (
            <>
              <div className="metro-legend-card__divider" />
              <div className="metro-legend-card__footer">
                {model.symbols.length > 0 ? (
                  <div className="metro-legend-card__symbols">
                    {model.symbols.map((sym) => (
                      <span key={sym.kind} className="metro-legend-card__symbol-item">
                        <LegendSymbolGlyph
                          kind={sym.kind}
                          isDark={model.isDark}
                          stationShape={stylePreset.stationShape}
                        />
                        <span>{sym.label}</span>
                      </span>
                    ))}
                  </div>
                ) : null}
                {model.badges.length > 0 ? (
                  <div className="metro-legend-card__badges">
                    {model.badges.map((kind) => {
                      const def = STATION_BADGE_MAP[kind];
                      return (
                        <span key={kind} className="metro-legend-card__badge-item">
                          <StationBadgeIcon
                            kind={kind}
                            size={14}
                            color={def ? (model.isDark ? def.accentDark : def.accentLight) : undefined}
                          />
                          <span>{getStationBadgeLabel(kind, isEn)}</span>
                        </span>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </>
      ) : null}
    </aside>
  );
};

export default MapLegendCard;
