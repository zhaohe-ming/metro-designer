import React, { useEffect, useMemo, useState } from 'react';
import { Button, Input, Slider, Space, Switch, message } from 'antd';
import { DownloadOutlined, FileImageOutlined } from '@ant-design/icons';
import { Line, MapSettings, Section, Station } from '../types';
import DraggableModal from './DraggableModal';
import { isAndroidClient, saveAndroidExport } from '../lib/androidClient';
import { hasDesktopBridge, saveDesktopExport } from '../lib/desktopClient';
import { sanitizeProjectFilename } from '../lib/projectFile';
import { trackEvent } from '../lib/analyticsClient';
import {
  buildPosterSvg,
  POSTER_ASPECT_PRESETS,
  POSTER_TEMPLATES,
  PosterAspectPreset,
  PosterStudioConfig,
  PosterTemplateId,
  rasterizePosterSvgToPngBlob
} from '../lib/posterStudio';

export interface PosterExportModalProps {
  open: boolean;
  lines: Line[];
  stations: Station[];
  sections: Section[];
  mapSettings: MapSettings;
  mapName?: string;
  language?: 'zh-CN' | 'en-US';
  allowSvgExport?: boolean;
  exportWatermark?: boolean;
  onRequireUpgrade?: (reason: string) => void;
  onClose: () => void;
}

const DEFAULT_YEAR = `${new Date().getFullYear()}`;

const PosterExportModal: React.FC<PosterExportModalProps> = ({
  open,
  lines,
  stations,
  sections,
  mapSettings,
  mapName = '',
  language = 'zh-CN',
  allowSvgExport = true,
  exportWatermark = false,
  onRequireUpgrade,
  onClose
}) => {
  const isEn = language === 'en-US';
  const [aspect, setAspect] = useState<PosterAspectPreset>('xhs_3_4');
  const [template, setTemplate] = useState<PosterTemplateId>(
    mapSettings.canvasTheme === 'dark' ? 'midnight' : 'editorial'
  );
  const [title, setTitle] = useState<string>('');
  const [subtitle, setSubtitle] = useState<string>('RAIL TRANSIT SYSTEM MAP');
  const [edition, setEdition] = useState<string>(`${DEFAULT_YEAR} EDITION`);
  const [watermark, setWatermark] = useState<string>('TransitCanvas');
  const [showLegend, setShowLegend] = useState<boolean>(true);
  const [showStats, setShowStats] = useState<boolean>(true);
  const [showCompass, setShowCompass] = useState<boolean>(true);
  const [mapPaddingPct, setMapPaddingPct] = useState<number>(6);
  const [exporting, setExporting] = useState<'png' | 'svg' | null>(null);

  // 每次打开弹窗时同步当前地图名称与画布明暗偏好
  useEffect(() => {
    if (!open) return;
    setTitle(mapName?.trim() || (isEn ? 'Rail Transit Network' : '城市轨道交通线网图'));
    if (mapSettings.canvasTheme === 'dark') {
      setTemplate('midnight');
    } else if (template === 'midnight') {
      setTemplate('editorial');
    }
  }, [open, mapName]);

  const config: PosterStudioConfig = useMemo(
    () => ({
      aspect,
      template,
      title,
      subtitle,
      edition,
      watermark,
      showLegend,
      showStats,
      showCompass,
      mapPaddingPct
    }),
    [aspect, template, title, subtitle, edition, watermark, showLegend, showStats, showCompass, mapPaddingPct]
  );

  const svgContent = useMemo(() => {
    if (!open) return '';
    return buildPosterSvg({
      lines,
      stations,
      sections,
      mapSettings,
      config,
      language,
      forceBrandWatermark: exportWatermark
    });
  }, [open, lines, stations, sections, mapSettings, config, language, exportWatermark]);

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

  const aspectMeta =
    POSTER_ASPECT_PRESETS.find((a) => a.id === aspect) || POSTER_ASPECT_PRESETS[0];
  const tplMeta = POSTER_TEMPLATES.find((t) => t.id === template) || POSTER_TEMPLATES[0];
  const exportScale = exportWatermark ? 2 : 2.5;
  const exportPxW = Math.min(4800, Math.round(aspectMeta.width * exportScale));
  const exportPxH = Math.min(4800, Math.round(aspectMeta.height * exportScale));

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
    const base = sanitizeProjectFilename(`${title || mapName || 'transit-poster'}-${template}-${aspect}`);
    return `${base}.${ext}`;
  };

  const handleExportSvg = async () => {
    if (!allowSvgExport) {
      onRequireUpgrade?.(
        isEn
          ? 'Lossless Vector SVG poster export is a Pro / Founding feature.'
          : '成品海报无损矢量 SVG 导出为 Pro / Founding 会员权益，当前 Free 版可免费导出高清 PNG 海报。'
      );
      return;
    }
    if (!svgContent) return;
    setExporting('svg');
    try {
      const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
      await saveBlob(blob, makeFilename('svg'));
      trackEvent('export_svg', 'poster');
    } catch (err: any) {
      message.error(err?.message || (isEn ? 'SVG export failed' : '海报 SVG 导出失败'));
    } finally {
      setExporting(null);
    }
  };

  const handleExportPng = async () => {
    if (!svgContent) return;
    setExporting('png');
    try {
      const blob = await rasterizePosterSvgToPngBlob(svgContent, exportScale);
      await saveBlob(blob, makeFilename('png'));
      trackEvent('export_png', 'poster');
    } catch (err: any) {
      message.error(err?.message || (isEn ? 'PNG export failed' : '海报 PNG 导出失败'));
    } finally {
      setExporting(null);
    }
  };

  return (
    <DraggableModal
      open={open}
      onCancel={onClose}
      width={1080}
      title={isEn ? 'Poster Studio · Framed Network Export' : '成品海报排版导出（Poster Studio）'}
      footer={null}
      destroyOnHidden
      className="metro-poster-modal"
    >
      <div className="metro-poster-studio">
        {/* 左侧实时海报画廊预览 */}
        <div className={`metro-poster-stage${tplMeta.isDark ? ' is-dark-stage' : ''}`}>
          {previewUrl ? (
            <img
              src={previewUrl}
              alt={title || (isEn ? 'Transit poster preview' : '轨交成品海报预览')}
              draggable={false}
              className="metro-poster-stage__img"
            />
          ) : null}
        </div>

        {/* 右侧排版控制面板 */}
        <div className="metro-poster-controls">
          <div className="metro-poster-group">
            <div className="metro-poster-group__label">
              {isEn ? 'Aspect Ratio' : '画幅比例（社媒 / 打印）'}
            </div>
            <div className="metro-poster-aspect-grid">
              {POSTER_ASPECT_PRESETS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`metro-poster-aspect-btn${aspect === item.id ? ' is-active' : ''}`}
                  onClick={() => setAspect(item.id)}
                >
                  <strong>{item.ratioLabel}</strong>
                  <span>{isEn ? item.labelEn : item.labelZh}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="metro-poster-group">
            <div className="metro-poster-group__label">
              {isEn ? 'Poster Style' : '海报版式风格'}
            </div>
            <div className="metro-poster-template-grid">
              {POSTER_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  className={`metro-poster-tpl-card${template === tpl.id ? ' is-active' : ''}`}
                  onClick={() => setTemplate(tpl.id)}
                >
                  <span
                    className="metro-poster-tpl-card__swatch"
                    style={{ background: tpl.swatchBg, borderColor: tpl.swatchAccent }}
                  >
                    <i style={{ background: tpl.swatchAccent }} />
                  </span>
                  <span className="metro-poster-tpl-card__text">
                    <strong>{isEn ? tpl.labelEn : tpl.labelZh}</strong>
                    <small>{isEn ? tpl.descEn : tpl.descZh}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="metro-poster-group">
            <div className="metro-poster-group__label">
              {isEn ? 'Typography & Credits' : '题头文案与署名'}
            </div>
            <div className="metro-poster-fields">
              <Input
                size="small"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={40}
                addonBefore={isEn ? 'Title' : '主标题'}
                placeholder={isEn ? 'Network title' : '如：成都轨道交通线网图'}
              />
              <Input
                size="small"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                maxLength={60}
                addonBefore={isEn ? 'Sub' : '副标题'}
                placeholder="RAIL TRANSIT SYSTEM MAP"
              />
              <div className="metro-poster-fields-row">
                <div className="metro-poster-mini-field">
                  <span>{isEn ? 'Edition' : '版本年份'}</span>
                  <Input
                    size="small"
                    value={edition}
                    onChange={(e) => setEdition(e.target.value)}
                    maxLength={24}
                    placeholder="2026 EDITION"
                  />
                </div>
                <div className="metro-poster-mini-field">
                  <span>{isEn ? 'Watermark' : '署名水印'}</span>
                  <Input
                    size="small"
                    value={watermark}
                    onChange={(e) => setWatermark(e.target.value)}
                    maxLength={32}
                    placeholder="TransitCanvas"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="metro-poster-group">
            <div className="metro-poster-group__label">
              {isEn ? 'Layout Details' : '元素开关与留白'}
            </div>
            <div className="metro-poster-toggles">
              <label className="metro-poster-toggle-row">
                <span>{isEn ? 'Line legend & symbols' : '底部线路图例与符号'}</span>
                <Switch size="small" checked={showLegend} onChange={setShowLegend} />
              </label>
              <label className="metro-poster-toggle-row">
                <span>{isEn ? 'Network line/station count' : '线路与站点统计'}</span>
                <Switch size="small" checked={showStats} onChange={setShowStats} />
              </label>
              <label className="metro-poster-toggle-row">
                <span>{isEn ? 'North compass rose' : '极简指北针'}</span>
                <Switch size="small" checked={showCompass} onChange={setShowCompass} />
              </label>
            </div>
            <div className="metro-poster-slider-row">
              <span>{isEn ? 'Map breathing margin' : '画框内留白'}</span>
              <Slider
                min={0}
                max={20}
                step={2}
                value={mapPaddingPct}
                onChange={setMapPaddingPct}
                style={{ flex: 1, margin: '0 8px' }}
              />
              <small>{mapPaddingPct}%</small>
            </div>
          </div>
        </div>
      </div>

      <div className="metro-poster-footer">
        <span className="metro-poster-footer__meta">
          {isEn
            ? `Output: ${exportPxW} × ${exportPxH} px PNG · Lossless vector SVG ready`
            : `高清输出约 ${exportPxW} × ${exportPxH} px · 适合小红书 / B站 / A3 印刷装裱`}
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
            {isEn ? 'Export HD Poster PNG' : '导出高清海报 PNG'}
          </Button>
        </Space>
      </div>
    </DraggableModal>
  );
};

export default PosterExportModal;
