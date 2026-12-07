import React, { useMemo, useState } from 'react';
import { Button } from 'antd';
import {
  ReloadOutlined
} from '@ant-design/icons';
import DraggableModal from './DraggableModal';
import {
  LightCityArchetype
} from '../types';
import {
  buildLightCitySvgLayer,
  generateLightCity,
  getLightCityPalette,
  getLightCityPreviewViewBox,
  LIGHT_CITY_ARCHETYPES,
  shouldFeatherLightCityEdges
} from '../lib/lightCity';


interface PreviewEntry {
  svg: string;
  viewBox: string;
}

const staticRealPreviewCache = new Map<string, PreviewEntry>();

interface LightCityPickerModalProps {
  open: boolean;
  initialArchetype?: LightCityArchetype;
  initialSeed?: number;
  isDark?: boolean;
  language?: 'zh-CN' | 'en-US';
  onCancel: () => void;
  onConfirm: (archetype: LightCityArchetype, seed: number, openSculptImmediately: boolean) => void;
}

export const LightCityPickerModal: React.FC<LightCityPickerModalProps> = ({
  open,
  initialArchetype = 'london',
  initialSeed,
  isDark = false,
  language = 'zh-CN',
  onCancel,
  onConfirm
}) => {
  const [selected, setSelected] = useState<LightCityArchetype>(initialArchetype);
  const [seedBase, setSeedBase] = useState<number>(() => initialSeed || Math.floor(100000 + Math.random() * 899999));
  const isEn = language === 'en-US';
  const pal = getLightCityPalette(isDark);

  const previews = useMemo(() => {
    const map = new Map<LightCityArchetype, PreviewEntry>();
    if (!open) return map;
    LIGHT_CITY_ARCHETYPES.forEach((meta, idx) => {
      if (meta.id === 'custom') {
        map.set(meta.id, { svg: '', viewBox: '-60 -130 1640 1200' });
        return;
      }
      if (shouldFeatherLightCityEdges({ archetype: meta.id })) {
        const cacheKey = `${meta.id}_${isDark ? 1 : 0}_${language}`;
        let cached = staticRealPreviewCache.get(cacheKey);
        if (!cached) {
          const generated = generateLightCity({
            archetype: meta.id,
            seed: 1001 + idx * 17,
            language
          });
          cached = {
            svg: buildLightCitySvgLayer(generated, isDark),
            viewBox: getLightCityPreviewViewBox(generated)
          };
          staticRealPreviewCache.set(cacheKey, cached);
        }
        map.set(meta.id, cached);
        return;
      }
      const generated = generateLightCity({
        archetype: meta.id,
        seed: seedBase + idx * 97,
        language
      });
      map.set(meta.id, {
        svg: buildLightCitySvgLayer(generated, isDark),
        viewBox: getLightCityPreviewViewBox(generated)
      });
    });
    return map;
  }, [open, seedBase, isDark, language]);

  return (
    <DraggableModal
      open={open}
      title={isEn ? 'Choose Light City Basemap' : '选择轻城市底图地貌'}
      onCancel={onCancel}
      width={688}
      footer={
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, width: '100%' }}>
          <Button
            icon={<ReloadOutlined />}
            onClick={() => setSeedBase(Math.floor(100000 + Math.random() * 899999))}
          >
            {isEn ? 'Shuffle Layouts' : '换一批随机形态'}
          </Button>
          <div style={{ display: 'flex', gap: 8, marginLeft: 'auto' }}>
            <Button onClick={onCancel}>{isEn ? 'Cancel' : '取消'}</Button>
            <Button
              type="primary"
              onClick={() => {
                const idx = Math.max(0, LIGHT_CITY_ARCHETYPES.findIndex((m) => m.id === selected));
                onConfirm(selected, seedBase + idx * 97, selected === 'custom');
              }}
            >
              {selected === 'custom'
                ? isEn
                  ? 'Enter Terrain Sculpt'
                  : '进入手绘造景'
                : isEn
                  ? 'Apply Light City'
                  : '应用此地貌'}
            </Button>
          </div>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ fontSize: 13, color: 'var(--color-text-muted, #64748b)', lineHeight: 1.6 }}>
          {isEn
            ? 'Paper-grey minimalist urban context inspired by Mini Metro. Generated rivers, parks, and boulevards can all be freely reshaped with terrain brushes.'
            : '克制的纸感浅灰底图，仅保留水系、绿地片区、骨干大道与浅水印地名。应用任意模板后，均可点击画布上方「编辑底图」自由增删改河流、洲岛、绿地与街道。'}
        </div>

        <div
          className="metro-lightcity-picker-grid"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(min(176px, 100%), 1fr))',
            gap: 12,
            maxHeight: '62vh',
            overflowY: 'auto',
            paddingRight: 4
          }}
          role="radiogroup"
          aria-label={isEn ? 'Light City Archetypes' : '轻城市地貌原型'}
        >
          {LIGHT_CITY_ARCHETYPES.map((meta) => {
            const active = selected === meta.id;
            const preview = previews.get(meta.id);
            const svgInner = preview?.svg || '';
            const svgViewBox = preview?.viewBox || '-60 -130 1640 1200';
            return (
              <button
                key={meta.id}
                type="button"
                onClick={() => setSelected(meta.id)}
                style={{
                  textAlign: 'left',
                  padding: 10,
                  borderRadius: 14,
                  cursor: 'pointer',
                  color: 'var(--color-text, #0f172a)',
                  border: active ? '2px solid var(--color-primary-500, #2563eb)' : '1px solid var(--color-border, #e2e8f0)',
                  background: active ? 'rgba(59, 130, 246, 0.12)' : 'var(--color-surface-subtle, #f8fafc)',
                  transition: 'border-color 140ms ease, transform 140ms ease'
                }}
              >
                <div
                  style={{
                    width: '100%',
                    height: 104,
                    borderRadius: 10,
                    overflow: 'hidden',
                    border: '1px solid rgba(148, 163, 184, 0.22)',
                    background: pal.canvasBg,
                    marginBottom: 8,
                    display: 'grid',
                    placeItems: 'center'
                  }}
                >
                  {meta.id === 'custom' ? (
                    <span style={{ fontSize: 12, fontWeight: 600, color: isDark ? '#94a3b8' : '#64748b' }}>
                      {isEn ? '+ Freehand Terrain Canvas' : '+ 纯手绘自由造景画布'}
                    </span>
                  ) : (
                    <svg
                      viewBox={svgViewBox}
                      width="100%"
                      height="100%"
                      preserveAspectRatio="xMidYMid slice"
                      aria-hidden="true"
                      dangerouslySetInnerHTML={{ __html: svgInner }}
                    />
                  )}
                </div>
                <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 2 }}>
                  {isEn ? meta.en : meta.zh}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--color-text-muted, #64748b)', lineHeight: 1.45 }}>
                  {isEn ? meta.hintEn : meta.hintZh}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </DraggableModal>
  );
};


export { LightCitySculptBar } from './LightCitySculptBar';
export type { TerrainTool } from './LightCitySculptBar';
