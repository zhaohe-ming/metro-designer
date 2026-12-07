import React from 'react';
import { Input, Slider } from 'antd';
import {
  CheckOutlined,
  DeleteOutlined,
  ReloadOutlined
} from '@ant-design/icons';
import ElasticCapsuleTabs from './ElasticCapsuleTabs';
import {
  LightCityFeature,
  LightCityLabelKind,
  LightCityRoadKind,
  LightCityZoneKind
} from '../types';

export type TerrainTool = 'select' | 'river' | 'waterArea' | 'zone' | 'road' | 'label';

interface LightCitySculptBarProps {
  tool: TerrainTool;
  onChangeTool: (tool: TerrainTool) => void;
  riverWidth: number;
  onChangeRiverWidth: (w: number) => void;
  waterSubKind: 'water' | 'island';
  onChangeWaterSubKind: (k: 'water' | 'island') => void;
  zoneSubKind: Exclude<LightCityZoneKind, 'island'>;
  onChangeZoneSubKind: (k: Exclude<LightCityZoneKind, 'island'>) => void;
  roadSubKind: LightCityRoadKind;
  onChangeRoadSubKind: (k: LightCityRoadKind) => void;
  labelSubKind: LightCityLabelKind;
  onChangeLabelSubKind: (k: LightCityLabelKind) => void;
  draftPointCount: number;
  onFinishDraft: (closeLoop?: boolean) => void;
  onCancelDraft: () => void;
  selectedFeature: LightCityFeature | null;
  onUpdateSelectedFeature: (patch: Partial<LightCityFeature>) => void;
  onDeleteSelectedFeature: () => void;
  onRerollCity: () => void;
  onOpenTemplatePicker: () => void;
  onExitSculpt: () => void;
  language?: 'zh-CN' | 'en-US';
}

export const LightCitySculptBar: React.FC<LightCitySculptBarProps> = ({
  tool,
  onChangeTool,
  riverWidth,
  onChangeRiverWidth,
  waterSubKind,
  onChangeWaterSubKind,
  zoneSubKind,
  onChangeZoneSubKind,
  roadSubKind,
  onChangeRoadSubKind,
  labelSubKind,
  onChangeLabelSubKind,
  draftPointCount,
  onFinishDraft,
  onCancelDraft,
  selectedFeature,
  onUpdateSelectedFeature,
  onDeleteSelectedFeature,
  onRerollCity,
  onOpenTemplatePicker,
  onExitSculpt,
  language = 'zh-CN'
}) => {
  const isEn = language === 'en-US';
  const minPoints = tool === 'river' || tool === 'road' ? 2 : 3;
  const hasBrushContext =
    tool === 'river' ||
    (draftPointCount === 0 && (tool === 'waterArea' || tool === 'zone' || tool === 'road' || tool === 'label'));
  const hasDraftControls = draftPointCount > 0;
  const hasSelectionControls = tool === 'select' && Boolean(selectedFeature);
  const hasContext = hasBrushContext || hasDraftControls || hasSelectionControls;

  return (
    <div
      className="metro-draw-subbar metro-lightcity-sculpt-bar"
      role="toolbar"
      aria-label={isEn ? 'Terrain sculpt tools' : '轻城市底图造景工具栏'}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="metro-lightcity-sculpt-bar__brushes">
        <ElasticCapsuleTabs<TerrainTool>
          size="sm"
          ariaLabel={isEn ? 'Terrain brushes' : '地形画笔切换'}
          value={tool}
          onChange={onChangeTool}
          options={[
            { value: 'select', label: isEn ? 'Shape' : '塑形' },
            { value: 'river', label: isEn ? 'River' : '河流' },
            { value: 'waterArea', label: isEn ? 'Water' : '湖海/洲' },
            { value: 'zone', label: isEn ? 'Zone' : '片区' },
            { value: 'road', label: isEn ? 'Road' : '干道' },
            { value: 'label', label: isEn ? 'Label' : '地名' }
          ]}
        />
      </div>

      {/* 各画笔上下文子控制（桌面端保持单行胶囊，移动端自动独立成行防横向溢出） */}
      {hasContext && (
        <>
          <span className="metro-draw-subbar__sep" />
          <div className="metro-lightcity-sculpt-bar__context">
            {tool === 'river' && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                <span style={{ fontSize: 12, opacity: 0.82 }}>{riverWidth}px</span>
                <div style={{ width: 64 }}>
                  <Slider min={14} max={160} step={2} value={riverWidth} onChange={onChangeRiverWidth} tooltip={{ open: false }} />
                </div>
              </div>
            )}

            {draftPointCount === 0 && tool === 'waterArea' && (
              <ElasticCapsuleTabs<'water' | 'island'>
                size="sm"
                ariaLabel="水域或洲岛"
                value={waterSubKind}
                onChange={onChangeWaterSubKind}
                options={[
                  { value: 'water', label: isEn ? 'Water' : '湖海' },
                  { value: 'island', label: isEn ? 'Island' : '洲岛' }
                ]}
              />
            )}

            {draftPointCount === 0 && tool === 'zone' && (
              <ElasticCapsuleTabs<'urban' | 'park'>
                size="sm"
                ariaLabel="片区类型"
                value={zoneSubKind}
                onChange={onChangeZoneSubKind}
                options={[
                  { value: 'urban', label: isEn ? 'Urban' : '城区' },
                  { value: 'park', label: isEn ? 'Park' : '绿地' }
                ]}
              />
            )}

            {draftPointCount === 0 && tool === 'road' && (
              <ElasticCapsuleTabs<LightCityRoadKind>
                size="sm"
                ariaLabel="干道等级"
                value={roadSubKind}
                onChange={onChangeRoadSubKind}
                options={[
                  { value: 'express', label: isEn ? 'Express' : '快速路' },
                  { value: 'arterial', label: isEn ? 'Road' : '主干道' },
                  { value: 'street', label: isEn ? 'Street' : '街巷' }
                ]}
              />
            )}

            {draftPointCount === 0 && tool === 'label' && (
              <ElasticCapsuleTabs<LightCityLabelKind>
                size="sm"
                ariaLabel="地名等级"
                value={labelSubKind}
                onChange={onChangeLabelSubKind}
                options={[
                  { value: 'district', label: isEn ? 'District' : '大区' },
                  { value: 'subdistrict', label: isEn ? 'Area' : '片区' },
                  { value: 'water', label: isEn ? 'Water' : '水体' }
                ]}
              />
            )}

            {/* 正在落点绘制中的收笔控制 */}
            {hasDraftControls && (
              <>
                {hasBrushContext && <span className="metro-draw-subbar__sep" />}
                {draftPointCount >= minPoints && (
                  <button
                    type="button"
                    className="metro-draw-subbar__pill is-active"
                    onClick={() => onFinishDraft(false)}
                    title="右键或回车亦可直接完成"
                  >
                    <CheckOutlined /> {isEn ? 'Finish' : '完成'} ({draftPointCount})
                  </button>
                )}
                {tool === 'road' && draftPointCount >= 3 && (
                  <button
                    type="button"
                    className="metro-draw-subbar__pill"
                    onClick={() => onFinishDraft(true)}
                  >
                    {isEn ? 'Ring' : '成环'}
                  </button>
                )}
                <button
                  type="button"
                  className="metro-draw-subbar__pill"
                  onClick={onCancelDraft}
                >
                  {isEn ? 'Cancel' : '取消'}
                </button>
              </>
            )}

            {/* 选中既有地形要素时的属性与删除控制 */}
            {hasSelectionControls && selectedFeature && (
              <>
                {selectedFeature.type === 'river' && (
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                    <span style={{ fontSize: 12 }}>{selectedFeature.width}px</span>
                    <div style={{ width: 62 }}>
                      <Slider
                        min={14}
                        max={160}
                        step={2}
                        value={selectedFeature.width}
                        onChange={(v) => onUpdateSelectedFeature({ width: v } as any)}
                        tooltip={{ open: false }}
                      />
                    </div>
                  </div>
                )}
                {selectedFeature.type === 'zone' && (
                  <ElasticCapsuleTabs<LightCityZoneKind>
                    size="sm"
                    ariaLabel="切换片区属性"
                    value={selectedFeature.kind}
                    onChange={(k) => onUpdateSelectedFeature({ kind: k } as any)}
                    options={[
                      { value: 'urban', label: isEn ? 'Urban' : '城区' },
                      { value: 'park', label: isEn ? 'Park' : '绿地' },
                      { value: 'island', label: isEn ? 'Island' : '洲岛' }
                    ]}
                  />
                )}
                {selectedFeature.type === 'road' && (
                  <>
                    <ElasticCapsuleTabs<LightCityRoadKind>
                      size="sm"
                      ariaLabel="切换干道等级"
                      value={selectedFeature.kind}
                      onChange={(k) => onUpdateSelectedFeature({ kind: k } as any)}
                      options={[
                        { value: 'express', label: isEn ? 'Express' : '快速路' },
                        { value: 'arterial', label: isEn ? 'Road' : '主干道' },
                        { value: 'street', label: isEn ? 'Street' : '街巷' }
                      ]}
                    />
                    <button
                      type="button"
                      className="metro-draw-subbar__pill"
                      onClick={() =>
                        onUpdateSelectedFeature({
                          closed: selectedFeature.points.length >= 3 ? !selectedFeature.closed : false
                        } as any)
                      }
                    >
                      {selectedFeature.closed ? (isEn ? 'Open' : '解环') : isEn ? 'Ring' : '成环'}
                    </button>
                  </>
                )}
                {selectedFeature.type === 'label' && (
                  <Input
                    size="small"
                    style={{ width: 104, borderRadius: 8 }}
                    value={selectedFeature.text}
                    maxLength={24}
                    onChange={(e) => onUpdateSelectedFeature({ text: e.target.value } as any)}
                  />
                )}
                <button
                  type="button"
                  className="metro-draw-subbar__pill"
                  style={{ color: '#ef4444' }}
                  onClick={onDeleteSelectedFeature}
                  title={isEn ? 'Delete (Del)' : '删除选中要素 (Delete)'}
                >
                  <DeleteOutlined />
                </button>
              </>
            )}
          </div>
        </>
      )}

      <span className="metro-draw-subbar__sep" />

      <div className="metro-lightcity-sculpt-bar__actions">
        <div className="metro-lightcity-sculpt-bar__actions-left">
          <button type="button" className="metro-draw-subbar__pill" onClick={onRerollCity} title="随机刷新当前模板城市形态">
            <ReloadOutlined /> {isEn ? 'Shuffle' : '换城'}
          </button>
          <button type="button" className="metro-draw-subbar__pill" onClick={onOpenTemplatePicker}>
            {isEn ? 'Presets' : '模板'}
          </button>
        </div>
        <button
          type="button"
          className="metro-draw-subbar__pill metro-draw-subbar__pill--lift"
          onClick={onExitSculpt}
        >
          <CheckOutlined /> {isEn ? 'Done' : '完成造景'}
        </button>
      </div>
    </div>
  );
};

