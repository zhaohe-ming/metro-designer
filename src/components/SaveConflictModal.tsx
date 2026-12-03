import React from 'react';
import { Button, Popconfirm } from 'antd';
import {
  CloudDownloadOutlined,
  CopyOutlined,
  ExclamationCircleOutlined,
  WarningOutlined
} from '@ant-design/icons';
import DraggableModal from './DraggableModal';
import type { MapSummary } from '../api';

export interface SaveConflictState {
  mapId: string;
  mapName: string;
  serverMap: MapSummary;
  localCounts: {
    lineCount: number;
    stationCount: number;
    sectionCount: number;
  };
  localUpdatedAt?: string;
  localRevision?: number;
}

interface SaveConflictModalProps {
  open: boolean;
  conflict: SaveConflictState | null;
  language: 'zh-CN' | 'en-US';
  busyAction: 'copy' | 'reload' | 'overwrite' | null;
  onCancel: () => void;
  onSaveAsCopy: () => void;
  onLoadLatest: () => void;
  onForceOverwrite: () => void;
}

function formatTime(iso?: string, isEn?: boolean): string {
  if (!iso) return isEn ? 'Unknown time' : '时间未知';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(isEn ? 'en-US' : 'zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
}

const SaveConflictModal: React.FC<SaveConflictModalProps> = ({
  open,
  conflict,
  language,
  busyAction,
  onCancel,
  onSaveAsCopy,
  onLoadLatest,
  onForceOverwrite
}) => {
  const isEn = language === 'en-US';
  const anyBusy = busyAction !== null;

  return (
    <DraggableModal
      open={open && Boolean(conflict)}
      onCancel={anyBusy ? undefined : onCancel}
      closable={!anyBusy}
      maskClosable={!anyBusy}
      width={560}
      footer={null}
      className="metro-conflict-modal"
      title={
        <div className="metro-conflict-title">
          <ExclamationCircleOutlined className="metro-conflict-title__icon" />
          <span>{isEn ? 'Cloud Save Conflict Detected' : '检测到云端版本冲突'}</span>
        </div>
      }
    >
      {conflict ? (
        <div className="metro-conflict-body">
          <p className="metro-conflict-desc">
            {isEn
              ? `“${conflict.mapName}” was updated on another device or tab after you opened it. Saving was paused so the newer cloud edits won’t be overwritten silently.`
              : `「${conflict.mapName}」在你打开后已被另一台设备或标签页更新。为防止静默覆盖另一端的编辑成果，本次保存已暂停。`}
          </p>

          <div className="metro-conflict-grid">
            <div className="metro-conflict-card is-cloud">
              <div className="metro-conflict-card__head">
                <span className="metro-conflict-card__label">
                  {isEn ? 'Latest in Cloud' : '云端最新版（另一端）'}
                </span>
                {typeof conflict.serverMap.revision === 'number' ? (
                  <span className="metro-conflict-card__rev">v{conflict.serverMap.revision}</span>
                ) : null}
              </div>
              <div className="metro-conflict-card__time">
                {formatTime(conflict.serverMap.updatedAt, isEn)}
              </div>
              <div className="metro-conflict-card__meta">
                {typeof conflict.serverMap.lineCount === 'number' &&
                typeof conflict.serverMap.stationCount === 'number'
                  ? isEn
                    ? `${conflict.serverMap.lineCount} lines · ${conflict.serverMap.stationCount} stations`
                    : `${conflict.serverMap.lineCount} 条线路 · ${conflict.serverMap.stationCount} 座车站`
                  : isEn
                    ? 'Updated remotely'
                    : '云端已包含较新提交'}
              </div>
            </div>

            <div className="metro-conflict-card is-local">
              <div className="metro-conflict-card__head">
                <span className="metro-conflict-card__label">
                  {isEn ? 'This Device (Unsaved)' : '本机当前画布（未保存）'}
                </span>
                {typeof conflict.localRevision === 'number' ? (
                  <span className="metro-conflict-card__rev">
                    {isEn ? `Base v${conflict.localRevision}` : `基于 v${conflict.localRevision}`}
                  </span>
                ) : null}
              </div>
              <div className="metro-conflict-card__time">
                {conflict.localUpdatedAt
                  ? `${isEn ? 'Synced ' : '上次同步 '}${formatTime(conflict.localUpdatedAt, isEn)}`
                  : isEn
                    ? 'Local edits'
                    : '本机编辑中'}
              </div>
              <div className="metro-conflict-card__meta">
                {isEn
                  ? `${conflict.localCounts.lineCount} lines · ${conflict.localCounts.stationCount} stations`
                  : `${conflict.localCounts.lineCount} 条线路 · ${conflict.localCounts.stationCount} 座车站`}
              </div>
            </div>
          </div>

          <div className="metro-conflict-actions">
            <Button
              type="primary"
              size="large"
              block
              icon={<CopyOutlined />}
              loading={busyAction === 'copy'}
              disabled={anyBusy && busyAction !== 'copy'}
              onClick={onSaveAsCopy}
            >
              {isEn ? 'Save as a New Copy (Recommended — Keeps Both)' : '另存为新副本（推荐，保留两份成果）'}
            </Button>

            <div className="metro-conflict-actions__row">
              <Button
                icon={<CloudDownloadOutlined />}
                loading={busyAction === 'reload'}
                disabled={anyBusy && busyAction !== 'reload'}
                onClick={onLoadLatest}
              >
                {isEn ? 'Load Latest Cloud Version' : '拉取云端最新版'}
              </Button>

              <Popconfirm
                title={isEn ? 'Overwrite the newer cloud version?' : '确定用本机内容覆盖云端？'}
                description={
                  isEn
                    ? 'Edits saved from the other device will be permanently replaced.'
                    : '另一台设备较新的修改将被替换且无法恢复。'
                }
                okText={isEn ? 'Overwrite' : '确认覆盖'}
                cancelText={isEn ? 'Cancel' : '取消'}
                okButtonProps={{ danger: true }}
                disabled={anyBusy}
                onConfirm={onForceOverwrite}
              >
                <Button
                  danger
                  icon={<WarningOutlined />}
                  loading={busyAction === 'overwrite'}
                  disabled={anyBusy && busyAction !== 'overwrite'}
                >
                  {isEn ? 'Overwrite Cloud' : '仍用本机覆盖云端'}
                </Button>
              </Popconfirm>
            </div>
          </div>
        </div>
      ) : null}
    </DraggableModal>
  );
};

export default SaveConflictModal;
