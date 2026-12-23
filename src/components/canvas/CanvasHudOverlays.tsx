import React from 'react';
import { createPortal } from 'react-dom';
import { Dropdown, Tooltip } from 'antd';
import { CloseOutlined, DownOutlined, QuestionCircleOutlined, SearchOutlined } from '@ant-design/icons';
import { Line as LineType, Station } from '../../types';
import MobileViewControls from '../MobileViewControls';
import { LegendCardIcon } from './MapLegendCard';

export interface CanvasHudOverlaysProps {
  language: 'zh-CN' | 'en-US';
  readOnly: boolean;
  isCompact: boolean;
  isAmapMode: boolean;
  scale: number;
  amapZoomLabel: string;
  mobileViewControlsHost?: HTMLElement | null;
  searchOpen: boolean;
  searchQuery: string;
  searchResults: Station[];
  searchInputRef: React.RefObject<HTMLInputElement>;
  stationToLines: Map<string, LineType[]>;
  legendVisible?: boolean;
  onToggleLegend?: () => void;
  hudLabels: {
    zoomOut: string;
    zoomIn: string;
    zoom: string;
    fitView: string;
    resetView: string;
    search: string;
    guide: string;
    legend?: string;
  };
  onChangeSearchQuery: (q: string) => void;
  onSetSearchOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  onCenterOnStation: (stationId: string, selectAfter?: boolean) => void;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onSetZoomPercent: (percent: number) => void;
  onFitView: () => void;
  onResetView: () => void;
  onOpenCheatsheet: () => void;
}

const CanvasHudOverlays: React.FC<CanvasHudOverlaysProps> = ({
  language,
  readOnly,
  isCompact,
  isAmapMode,
  scale,
  amapZoomLabel,
  mobileViewControlsHost,
  searchOpen,
  searchQuery,
  searchResults,
  searchInputRef,
  stationToLines,
  legendVisible,
  onToggleLegend,
  hudLabels,
  onChangeSearchQuery,
  onSetSearchOpen,
  onCenterOnStation,
  onZoomOut,
  onZoomIn,
  onSetZoomPercent,
  onFitView,
  onResetView,
  onOpenCheatsheet
}) => {
  const isEn = language === 'en-US';

  return (
    <>
      {/* Ctrl+F 快速搜站浮层 */}
      {searchOpen && (
        <div className="metro-canvas-search" role="search" onMouseDown={(e) => e.stopPropagation()}>
          <div className="metro-canvas-search__head">
            <SearchOutlined style={{ color: '#64748b', fontSize: 13 }} />
            <input
              ref={searchInputRef}
              className="metro-canvas-search__input"
              placeholder={isEn ? 'Station, sub-name, or line…' : '输入站名 / 副站名 / 线路名回车定位…'}
              value={searchQuery}
              onChange={(e) => onChangeSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && searchResults[0]) {
                  onCenterOnStation(searchResults[0].id, true);
                  onSetSearchOpen(false);
                } else if (e.key === 'Escape') {
                  onSetSearchOpen(false);
                }
              }}
            />
            <button
              type="button"
              className="metro-wp-arc-bar__icon-btn"
              onClick={() => onSetSearchOpen(false)}
              aria-label="关闭搜索"
            >
              <CloseOutlined style={{ fontSize: 11 }} />
            </button>
          </div>
          <div className="metro-canvas-search__list">
            {searchResults.length === 0 ? (
              <div style={{ padding: '10px 8px', fontSize: 12, color: '#94a3b8', textAlign: 'center' }}>
                {isEn ? 'No matching stations' : '未找到匹配站点'}
              </div>
            ) : (
              searchResults.map((st) => {
                const passingNames = (stationToLines.get(st.id) || []).map((l) => l.name).join(' · ');
                return (
                  <button
                    key={st.id}
                    type="button"
                    className="metro-canvas-search__item"
                    onClick={() => {
                      onCenterOnStation(st.id, true);
                      onSetSearchOpen(false);
                    }}
                  >
                    <span className="metro-canvas-search__label">
                      <span className="metro-canvas-search__name">{st.name}</span>
                      {st.subName ? (
                        <span className="metro-canvas-search__sub">{st.subName}</span>
                      ) : null}
                    </span>
                    <span className="metro-canvas-search__meta">{passingNames || (isEn ? 'Standalone' : '独立站点')}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* 右下角画布 HUD（右侧按钮统一 topRight 对齐，彻底防止 Tooltip 越过视口右边界撑出滚动条） */}
      {isCompact && mobileViewControlsHost ? (
        createPortal(
          <MobileViewControls
            language={language}
            isMapMode={isAmapMode}
            zoomLabel={isAmapMode ? amapZoomLabel : `${Math.round(scale * 100)}%`}
            onZoomOut={onZoomOut}
            onZoomIn={onZoomIn}
            onZoomPercent={onSetZoomPercent}
            onFitView={onFitView}
            onResetView={onResetView}
          />,
          mobileViewControlsHost
        )
      ) : !isCompact ? (
        <div className="metro-canvas-hud">
          <Tooltip title={hudLabels.zoomOut} placement="top">
            <button type="button" className="metro-canvas-hud__btn" onClick={onZoomOut} aria-label={hudLabels.zoomOut}>
              −
            </button>
          </Tooltip>
          {!isAmapMode ? (
            <Dropdown
              placement="top"
              trigger={['click']}
              menu={{
                items: [50, 75, 100, 125, 150, 200].map((percent) => ({
                  key: String(percent),
                  label: `${percent}%`,
                  onClick: () => onSetZoomPercent(percent)
                }))
              }}
            >
              <button type="button" className="metro-canvas-hud__value">
                {Math.round(scale * 100)}% <DownOutlined style={{ fontSize: 9 }} />
              </button>
            </Dropdown>
          ) : (
            <span className="metro-canvas-hud__value metro-canvas-hud__value--static">
              {hudLabels.zoom} {amapZoomLabel}
            </span>
          )}
          <Tooltip title={hudLabels.zoomIn} placement="top">
            <button type="button" className="metro-canvas-hud__btn" onClick={onZoomIn} aria-label={hudLabels.zoomIn}>
              +
            </button>
          </Tooltip>
          <span className="metro-canvas-hud__divider" />
          <Tooltip title={hudLabels.fitView} placement="topRight">
            <button type="button" className="metro-canvas-hud__btn" onClick={onFitView} aria-label={hudLabels.fitView}>
              □
            </button>
          </Tooltip>
          <Tooltip title={hudLabels.resetView} placement="topRight">
            <button type="button" className="metro-canvas-hud__btn" onClick={onResetView} aria-label={hudLabels.resetView}>
              ⌂
            </button>
          </Tooltip>
          <span className="metro-canvas-hud__divider" />
          <Tooltip title={hudLabels.search} placement="topRight">
            <button
              type="button"
              className="metro-canvas-hud__btn"
              onClick={() => onSetSearchOpen((v) => !v)}
              aria-label={hudLabels.search}
            >
              <SearchOutlined style={{ fontSize: 12 }} />
            </button>
          </Tooltip>
          {!readOnly && onToggleLegend && (
            <Tooltip
              title={hudLabels.legend || (isEn ? 'Toggle legend card' : '显示 / 隐藏图例卡片')}
              placement="topRight"
            >
              <button
                type="button"
                className={`metro-canvas-hud__btn${legendVisible ? ' is-active' : ''}`}
                onClick={onToggleLegend}
                aria-label={hudLabels.legend || (isEn ? 'Toggle legend card' : '显示 / 隐藏图例卡片')}
                aria-pressed={Boolean(legendVisible)}
              >
                <LegendCardIcon size={13} />
              </button>
            </Tooltip>
          )}
          {!readOnly && (
            <Tooltip title={hudLabels.guide} placement="topRight">
              <button
                type="button"
                className="metro-canvas-hud__btn"
                onClick={onOpenCheatsheet}
                aria-label={hudLabels.guide}
              >
                <QuestionCircleOutlined style={{ fontSize: 13 }} />
              </button>
            </Tooltip>
          )}
        </div>
      ) : null}
    </>
  );
};

export default CanvasHudOverlays;
