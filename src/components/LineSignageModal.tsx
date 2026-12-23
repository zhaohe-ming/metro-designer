import React, { useEffect, useMemo, useState } from 'react';
import { Button, Select, Space, message } from 'antd';
import { DownloadOutlined, FileImageOutlined } from '@ant-design/icons';
import { Line, Section, Station } from '../types';
import DraggableModal from './DraggableModal';
import ElasticCapsuleTabs from './ElasticCapsuleTabs';
import { LineStyleSwatch } from './LineStyleSwatch';
import { isAndroidClient, saveAndroidExport } from '../lib/androidClient';
import { hasDesktopBridge, saveDesktopExport } from '../lib/desktopClient';
import { sanitizeProjectFilename } from '../lib/projectFile';
import { trackEvent } from '../lib/analyticsClient';
import {
  buildLineSignageModel,
  buildLineSignageSvg,
  rasterizeSignageSvgToPngBlob,
  SignageLayoutMode,
  SignageTheme
} from '../lib/lineSignage';

interface LineSignageModalProps {
  open: boolean;
  lineId: string | null;
  lines: Line[];
  stations: Station[];
  sections: Section[];
  mapName?: string;
  defaultTheme?: SignageTheme;
  defaultShowSubNames?: boolean;
  language?: 'zh-CN' | 'en-US';
  allowSvgExport?: boolean;
  exportWatermark?: boolean;
  onRequireUpgrade?: (reason: string) => void;
  onClose: () => void;
  onSelectLineId: (lineId: string) => void;
}

const LineSignageModal: React.FC<LineSignageModalProps> = ({
  open,
  lineId,
  lines,
  stations,
  sections,
  mapName,
  defaultTheme = 'light',
  defaultShowSubNames = true,
  language = 'zh-CN',
  allowSvgExport = true,
  exportWatermark = false,
  onRequireUpgrade,
  onClose,
  onSelectLineId
}) => {
  const isEn = language === 'en-US';
  const [layout, setLayout] = useState<SignageLayoutMode>('strip');
  const [theme, setTheme] = useState<SignageTheme>(defaultTheme);
  const [showSubNames, setShowSubNames] = useState<boolean>(defaultShowSubNames);
  const [exporting, setExporting] = useState<'png' | 'svg' | null>(null);

  const activeLine = useMemo(
    () => lines.find((l) => l.id === lineId) || lines[0] || null,
    [lines, lineId]
  );

  useEffect(() => {
    if (open) {
      setTheme(defaultTheme);
      setShowSubNames(defaultShowSubNames);
    }
  }, [open, defaultTheme, defaultShowSubNames]);

  // Auto-suggest poster layout for very long lines (>24 stops) when switching line
  const model = useMemo(() => {
    if (!activeLine) return null;
    return buildLineSignageModel({ line: activeLine, lines, stations, sections });
  }, [activeLine, lines, stations, sections]);

  const hasSubNamesOnLine = Boolean(model && (model.subNameCount || 0) > 0);

  const svgContent = useMemo(() => {
    if (!model) return '';
    return buildLineSignageSvg(model, {
      layout,
      theme,
      mapName,
      language,
      showSubNames
    });
  }, [model, layout, theme, mapName, language, showSubNames]);

  const [previewUrl, setPreviewUrl] = useState<string>('');
  useEffect(() => {
    if (!svgContent) {
      setPreviewUrl('');
      return;
    }
    const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [svgContent]);

  const saveBlob = async (blob: Blob, filename: string) => {
    if (isAndroidClient) {
      await saveAndroidExport(blob, filename);
      return;
    }
    if (hasDesktopBridge()) {
      const saved = await saveDesktopExport(blob, filename);
      if (saved) message.success(isEn ? `Exported "${filename}"` : `已导出「${filename}」`);
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    message.success(isEn ? `Exported "${filename}"` : `已导出「${filename}」`);
  };

  const makeFilename = (ext: 'png' | 'svg') => {
    const modeTag = layout === 'strip' ? 'strip' : model?.isLoop ? 'loop-poster' : 'poster';
    const base = sanitizeProjectFilename(`${activeLine?.name || 'line'}-${modeTag}`);
    return `${base}.${ext}`;
  };

  const handleExportSvg = async () => {
    if (!allowSvgExport) {
      onRequireUpgrade?.(
        isEn
          ? 'Vector SVG export for station/carriage signage is a Pro / Founding feature.'
          : '单线站台 / 车厢导视图无损矢量 SVG 导出为 Pro / Founding 会员权益，当前 Free 版可免费导出高清 PNG。'
      );
      return;
    }
    if (!svgContent) return;
    setExporting('svg');
    try {
      const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
      await saveBlob(blob, makeFilename('svg'));
      trackEvent('export_signage', 'svg');
    } catch (err: any) {
      message.error(err?.message || (isEn ? 'Failed to export SVG' : 'SVG 导出失败'));
    } finally {
      setExporting(null);
    }
  };

  const handleExportPng = async () => {
    if (!svgContent) return;
    setExporting('png');
    try {
      const blob = await rasterizeSignageSvgToPngBlob(svgContent, exportWatermark ? 2 : 3);
      await saveBlob(blob, makeFilename('png'));
      trackEvent('export_signage', 'png');
    } catch (err: any) {
      message.error(err?.message || (isEn ? 'Failed to export PNG' : 'PNG 导出失败'));
    } finally {
      setExporting(null);
    }
  };

  return (
    <DraggableModal
      open={open}
      onCancel={onClose}
      width={980}
      title={isEn ? 'Station / Carriage Line Signage' : '站台 / 车厢单线导视图'}
      footer={null}
      destroyOnHidden
      className="metro-signage-modal"
    >
      <div className="metro-signage-toolbar">
        <Select
          className="metro-signage-line-select"
          value={activeLine?.id}
          onChange={onSelectLineId}
          options={lines.map((l) => ({
            value: l.id,
            label: (
              <span className="metro-signage-line-opt">
                <LineStyleSwatch
                  color={l.color}
                  lineStyle={l.lineStyle}
                  width={22}
                  height={11}
                  baseWidth={3.6}
                />
                <span>{l.name}</span>
              </span>
            )
          }))}
        />

        <div className="metro-signage-controls">
          <ElasticCapsuleTabs<SignageLayoutMode>
            ariaLabel={isEn ? 'Signage layout' : '导视图排布'}
            value={layout}
            onChange={setLayout}
            options={[
              { value: 'strip', label: isEn ? 'Carriage strip' : '车厢横条' },
              {
                value: 'poster',
                label: model?.isLoop
                  ? isEn
                    ? 'Loop poster'
                    : '环形海报'
                  : isEn
                    ? 'Wrapped poster'
                    : '折行海报'
              }
            ]}
          />

          <ElasticCapsuleTabs<SignageTheme>
            ariaLabel={isEn ? 'Signage theme' : '导视图主题'}
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'light', label: isEn ? 'Light board' : '亮色站台' },
              { value: 'dark', label: isEn ? 'Dark screen' : '暗色车厢' }
            ]}
          />

          {hasSubNamesOnLine ? (
            <ElasticCapsuleTabs<'bilingual' | 'primary'>
              ariaLabel={isEn ? 'Station sub-names' : '双语副站名'}
              value={showSubNames ? 'bilingual' : 'primary'}
              onChange={(next) => setShowSubNames(next === 'bilingual')}
              options={[
                { value: 'bilingual', label: isEn ? 'Bilingual' : '双语站名' },
                { value: 'primary', label: isEn ? 'Primary' : '仅主名' }
              ]}
            />
          ) : null}
        </div>
      </div>

      <div
        className={`metro-signage-preview${theme === 'dark' ? ' is-dark' : ''}${
          layout === 'strip' ? ' is-strip' : ' is-poster'
        }`}
      >
        {previewUrl ? (
          <img
            src={previewUrl}
            alt={activeLine ? `${activeLine.name}导视图` : '线路导视图'}
            draggable={false}
          />
        ) : null}
      </div>

      <div className="metro-signage-footer">
        <span className="metro-signage-footer__meta">
          {model
            ? isEn
              ? `${model.totalStations} stops · ${model.transferStationCount} transfers · High-DPI PNG & SVG ready`
              : `共 ${model.totalStations} 站 · ${model.transferStationCount} 换乘站${
                  layout === 'strip' ? ' · 左右拖动可预览完整长图' : ''
                }`
            : ''}
        </span>
        <Space size={8}>
          <Button
            icon={<DownloadOutlined />}
            loading={exporting === 'svg'}
            disabled={!svgContent || exporting === 'png'}
            onClick={() => void handleExportSvg()}
          >
            {isEn ? 'Export SVG' : '导出矢量 SVG'}
            {!allowSvgExport ? ' · Pro' : ''}
          </Button>
          <Button
            type="primary"
            icon={<FileImageOutlined />}
            loading={exporting === 'png'}
            disabled={!svgContent || exporting === 'svg'}
            onClick={() => void handleExportPng()}
          >
            {isEn ? 'Export PNG' : '导出高清 PNG'}
          </Button>
        </Space>
      </div>
    </DraggableModal>
  );
};

export default LineSignageModal;
