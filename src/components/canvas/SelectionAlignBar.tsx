import React from 'react';
import { Dropdown, Tooltip } from 'antd';
import { CloseOutlined, DownOutlined } from '@ant-design/icons';
import {
  StationAlignMode,
  StationDistributeAxis,
  StraightenStationsOptions
} from '../../lib/smartAlign';

interface SelectionAlignBarProps {
  stationCount: number;
  internalWaypointSectionCount: number;
  language?: 'zh-CN' | 'en-US';
  onAlign: (mode: StationAlignMode) => void;
  onDistribute: (axis: StationDistributeAxis) => void;
  onStraighten: (options: StraightenStationsOptions) => void;
  onClearInternalWaypoints: () => void;
  onClearSelection: () => void;
}

const AlignIcon: React.FC<{ mode: StationAlignMode }> = ({ mode }) => {
  switch (mode) {
    case 'left':
      return (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2.5 2.5v11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <rect x="4.5" y="4" width="8.5" height="3" rx="1" fill="currentColor" />
          <rect x="4.5" y="9" width="5.5" height="3" rx="1" fill="currentColor" opacity="0.72" />
        </svg>
      );
    case 'centerX':
      return (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 2v12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeDasharray="1.8 1.8" />
          <rect x="3" y="4" width="10" height="3" rx="1" fill="currentColor" />
          <rect x="4.75" y="9" width="6.5" height="3" rx="1" fill="currentColor" opacity="0.72" />
        </svg>
      );
    case 'right':
      return (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M13.5 2.5v11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <rect x="3" y="4" width="8.5" height="3" rx="1" fill="currentColor" />
          <rect x="6" y="9" width="5.5" height="3" rx="1" fill="currentColor" opacity="0.72" />
        </svg>
      );
    case 'top':
      return (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2.5 2.5h11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <rect x="4" y="4.5" width="3" height="8.5" rx="1" fill="currentColor" />
          <rect x="9" y="4.5" width="3" height="5.5" rx="1" fill="currentColor" opacity="0.72" />
        </svg>
      );
    case 'centerY':
      return (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2 8h12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeDasharray="1.8 1.8" />
          <rect x="4" y="3" width="3" height="10" rx="1" fill="currentColor" />
          <rect x="9" y="4.75" width="3" height="6.5" rx="1" fill="currentColor" opacity="0.72" />
        </svg>
      );
    case 'bottom':
    default:
      return (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2.5 13.5h11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <rect x="4" y="3" width="3" height="8.5" rx="1" fill="currentColor" />
          <rect x="9" y="6" width="3" height="5.5" rx="1" fill="currentColor" opacity="0.72" />
        </svg>
      );
  }
};

const DistributeIcon: React.FC<{ axis: StationDistributeAxis }> = ({ axis }) =>
  axis === 'horizontal' ? (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 3v10M13.5 3v10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="8" cy="8" r="2.1" fill="currentColor" />
      <path d="M4.2 8h1.2M10.6 8h1.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" opacity="0.65" />
    </svg>
  ) : (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 2.5h10M3 13.5h10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="8" cy="8" r="2.1" fill="currentColor" />
      <path d="M8 4.2v1.2M8 10.6v1.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" opacity="0.65" />
    </svg>
  );

const StraightenIcon: React.FC = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M3 13L13 3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    <circle cx="3.2" cy="12.8" r="1.7" fill="currentColor" />
    <circle cx="8" cy="8" r="1.7" fill="currentColor" />
    <circle cx="12.8" cy="3.2" r="1.7" fill="currentColor" />
  </svg>
);

const SelectionAlignBar: React.FC<SelectionAlignBarProps> = ({
  stationCount,
  internalWaypointSectionCount,
  language = 'zh-CN',
  onAlign,
  onDistribute,
  onStraighten,
  onClearInternalWaypoints,
  onClearSelection
}) => {
  const isEn = language === 'en-US';
  if (stationCount < 2) return null;

  const canDistribute = stationCount >= 3;

  const alignButtons: Array<{ mode: StationAlignMode; label: string }> = [
    { mode: 'left', label: isEn ? 'Align left' : '左对齐' },
    { mode: 'centerX', label: isEn ? 'Align horizontal center' : '水平居中' },
    { mode: 'right', label: isEn ? 'Align right' : '右对齐' },
    { mode: 'top', label: isEn ? 'Align top' : '顶对齐' },
    { mode: 'centerY', label: isEn ? 'Align vertical middle' : '垂直居中' },
    { mode: 'bottom', label: isEn ? 'Align bottom' : '底对齐' }
  ];

  const straightenMenuItems = [
    {
      key: 'oct-equal',
      label: isEn ? 'Octilinear & Equal Spacing (Default)' : '八方向等距拉直（默认）',
      onClick: () => onStraighten({ octilinear: true, equalSpacing: true, clearWaypoints: true })
    },
    {
      key: 'oct-project',
      label: isEn ? 'Octilinear Only (Keep Relative Spacing)' : '八方向拉直（保留原间距）',
      onClick: () => onStraighten({ octilinear: true, equalSpacing: false, clearWaypoints: true })
    },
    {
      key: 'free-equal',
      label: isEn ? 'Straight Line Between Endpoints' : '自由角度拉直（锚定首末站）',
      onClick: () => onStraighten({ octilinear: false, equalSpacing: true, clearWaypoints: true })
    },
    ...(internalWaypointSectionCount > 0
      ? [
          { type: 'divider' as const },
          {
            key: 'clear-waypoints',
            label: isEn
              ? `Clear internal waypoints (${internalWaypointSectionCount} sections)`
              : `仅清理选中区间拐点（${internalWaypointSectionCount} 段）`,
            onClick: () => onClearInternalWaypoints()
          }
        ]
      : [])
  ];

  return (
    <div
      className="metro-selection-align-bar"
      role="toolbar"
      aria-label={isEn ? 'Multi-station alignment tools' : '多选车站智能规整栏'}
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <span className="metro-selection-align-bar__badge">
        <span className="metro-selection-align-bar__dot" aria-hidden="true" />
        <span>{isEn ? `${stationCount} selected` : `已选 ${stationCount} 站`}</span>
      </span>

      <span className="metro-selection-align-bar__divider" aria-hidden="true" />

      <div className="metro-selection-align-bar__group" role="group" aria-label={isEn ? 'Align' : '对齐'}>
        {alignButtons.map((btn) => (
          <Tooltip key={btn.mode} title={btn.label} placement="top">
            <button
              type="button"
              className="metro-selection-align-bar__icon-btn"
              aria-label={btn.label}
              data-align-action={btn.mode}
              onClick={() => onAlign(btn.mode)}
            >
              <AlignIcon mode={btn.mode} />
            </button>
          </Tooltip>
        ))}
      </div>

      <span className="metro-selection-align-bar__divider" aria-hidden="true" />

      <div className="metro-selection-align-bar__group" role="group" aria-label={isEn ? 'Distribute' : '等距分布'}>
        <Tooltip
          title={
            canDistribute
              ? isEn
                ? 'Distribute horizontally'
                : '水平等距分布'
              : isEn
                ? 'Select at least 3 stations to distribute'
                : '至少选中 3 座车站才能等距分布'
          }
          placement="top"
        >
          <button
            type="button"
            className="metro-selection-align-bar__icon-btn"
            aria-label={isEn ? 'Distribute horizontally' : '水平等距分布'}
            data-align-action="distribute-horizontal"
            disabled={!canDistribute}
            onClick={() => onDistribute('horizontal')}
          >
            <DistributeIcon axis="horizontal" />
          </button>
        </Tooltip>
        <Tooltip
          title={
            canDistribute
              ? isEn
                ? 'Distribute vertically'
                : '垂直等距分布'
              : isEn
                ? 'Select at least 3 stations to distribute'
                : '至少选中 3 座车站才能等距分布'
          }
          placement="top"
        >
          <button
            type="button"
            className="metro-selection-align-bar__icon-btn"
            aria-label={isEn ? 'Distribute vertically' : '垂直等距分布'}
            data-align-action="distribute-vertical"
            disabled={!canDistribute}
            onClick={() => onDistribute('vertical')}
          >
            <DistributeIcon axis="vertical" />
          </button>
        </Tooltip>
      </div>

      <span className="metro-selection-align-bar__divider" aria-hidden="true" />

      <div className="metro-selection-align-bar__straighten-split">
        <Tooltip
          title={
            isEn
              ? 'Snap selected stations to nearest 0°/45°/90°/135° line with equal spacing (Ctrl+Z to undo)'
              : '将选中车站沿最近 0°/45°/90°/135° 标准线等距拉直，并自动清理内部抖动拐点（支持 Ctrl+Z 撤回）'
          }
          placement="top"
        >
          <button
            type="button"
            className="metro-selection-align-bar__primary-btn"
            data-align-action="straighten-octilinear"
            onClick={() => onStraighten({ octilinear: true, equalSpacing: true, clearWaypoints: true })}
          >
            <StraightenIcon />
            <span>{isEn ? 'Octilinear Straighten' : '八方向拉直'}</span>
          </button>
        </Tooltip>
        <Dropdown menu={{ items: straightenMenuItems }} trigger={['click']} placement="topRight">
          <button
            type="button"
            className="metro-selection-align-bar__split-arrow"
            aria-label={isEn ? 'More straighten options' : '更多拉直选项'}
            data-align-action="straighten-more"
          >
            <DownOutlined style={{ fontSize: 10 }} />
          </button>
        </Dropdown>
      </div>

      <Tooltip title={isEn ? 'Clear selection (Esc)' : '取消多选 (Esc)'} placement="top">
        <button
          type="button"
          className="metro-selection-align-bar__close-btn"
          aria-label={isEn ? 'Clear selection' : '取消多选'}
          onClick={onClearSelection}
        >
          <CloseOutlined style={{ fontSize: 11 }} />
        </button>
      </Tooltip>
    </div>
  );
};

export default SelectionAlignBar;
