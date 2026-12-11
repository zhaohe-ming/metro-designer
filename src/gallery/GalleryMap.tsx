import React, {useEffect,useMemo,useRef,useState} from 'react';
import {Button,Tooltip} from 'antd';
import {FullscreenOutlined,FullscreenExitOutlined,PlusOutlined,MinusOutlined,CompressOutlined} from '@ant-design/icons';
import Canvas from '../components/Canvas';
import { RouteNavIcon } from '../components/canvas/RoutePlannerPanel';
import {Graph} from './api';
import {AppAction} from '../lib/commandParser';
import {migrateLegacyGcj02MapToWgs84} from '../lib/coordTransform';
import {isCustomAmapActive,subscribeCustomAmapConfig} from '../lib/amapCustomConfig';
import {lngLatToWorldPx} from '../lib/geoTileMap';
import {normalizeMapSettings} from '../types';
const noop=()=>{};
export default function GalleryMap({
  graph,
  id,
  title,
  language = 'zh-CN'
}: {
  graph: Graph;
  id: string;
  title?: string;
  language?: 'zh-CN' | 'en-US';
}) {
  const isEn = language === 'en-US';
  const root=useRef<HTMLDivElement>(null);
  const [full,setFull]=useState(false),[command,setCommand]=useState<{seq:number;action:AppAction}|null>(null);
  const [amapCfgVersion,setAmapCfgVersion]=useState(0);
  useEffect(()=>subscribeCustomAmapConfig(()=>setAmapCfgVersion(v=>v+1)),[]);
  const normalizedGraph=useMemo(()=>{
    void amapCfgVersion;
    const migrated=migrateLegacyGcj02MapToWgs84({
      stations:graph.stations||[],
      sections:graph.sections||[],
      mapSettings:normalizeMapSettings({ ...(graph.mapSettings || {}), hideWaypoints: true })
    });
    // 未配置个人高德 Key 时，广场只读预览自动按经纬度相对位置投影至纯净示意图，确保访客零门槛流畅浏览线网
    if (migrated.mapSettings.baseMap.mode === 'amap' && !isCustomAmapActive()) {
      const z = migrated.mapSettings.baseMap.amap?.zoom || 12;
      const toPt = (item: { x: number; y: number; lng?: number; lat?: number }) =>
        typeof item.lng === 'number' && typeof item.lat === 'number'
          ? lngLatToWorldPx(item.lng, item.lat, z)
          : { x: item.x, y: item.y };
      const allPts = [
        ...migrated.stations.map(toPt),
        ...migrated.sections.flatMap((s) => (s.waypoints || []).map(toPt))
      ];
      const cx = allPts.length ? (Math.min(...allPts.map((p) => p.x)) + Math.max(...allPts.map((p) => p.x))) / 2 : 0;
      const cy = allPts.length ? (Math.min(...allPts.map((p) => p.y)) + Math.max(...allPts.map((p) => p.y))) / 2 : 0;
      const stations = migrated.stations.map((st) => {
        const p = toPt(st);
        return { ...st, x: p.x - cx + 640, y: p.y - cy + 360 };
      });
      const sections = migrated.sections.map((sec) => ({
        ...sec,
        waypoints: (sec.waypoints || []).map((wp) => {
          const p = toPt(wp);
          return { ...wp, x: p.x - cx + 640, y: p.y - cy + 360 };
        })
      }));
      return {
        ...graph,
        stations,
        sections,
        mapSettings: normalizeMapSettings({
          ...migrated.mapSettings,
          baseMap: { ...migrated.mapSettings.baseMap, mode: 'plain' }
        })
      };
    }
    return {...graph,stations:migrated.stations,sections:migrated.sections,mapSettings:migrated.mapSettings};
  },[graph,amapCfgVersion]);
  useEffect(()=>{
    if(!full)return;
    const previous=document.body.style.overflow;document.body.style.overflow='hidden';
    const close=(event:KeyboardEvent)=>{if(event.key==='Escape')setFull(false);};
    window.addEventListener('keydown',close);
    return()=>{document.body.style.overflow=previous;window.removeEventListener('keydown',close);};
  },[full]);
  const view=(type:'zoom_in'|'zoom_out'|'fit'|'toggle_route_planner')=>setCommand({seq:Date.now(),action:{type}});
  const fullscreenLabel = full
    ? (isEn ? 'Exit fullscreen' : '退出全屏')
    : (isEn ? 'Expand map' : '放大地图');
  const routePlannerLabel = isEn ? 'Route planner' : '路线规划';
  return <div ref={root} className={`gallery-map${full?' gallery-map--full':''}`}>
    <Canvas {...normalizedGraph} mapName={title} language={language} documentKey={`public-${id}`} readOnly currentLineId={null} fitOnMount
      onAddStation={noop} onUpdateStation={noop} onAddStationToLine={noop} onRenameStation={noop}
      onDeleteSection={noop} onReorderStations={noop} onDeleteStation={noop} viewCommand={command}/>
    <div className="gallery-map-tools"><Tooltip title={fullscreenLabel}><Button aria-label={fullscreenLabel} icon={full?<FullscreenExitOutlined/>:<FullscreenOutlined/>} onClick={()=>setFull(!full)}/></Tooltip>
      <Button aria-label={isEn ? 'Zoom in' : '放大'} icon={<PlusOutlined/>} onClick={()=>view('zoom_in')}/><Button aria-label={isEn ? 'Zoom out' : '缩小'} icon={<MinusOutlined/>} onClick={()=>view('zoom_out')}/><Button aria-label={isEn ? 'Fit to network' : '适应线网'} icon={<CompressOutlined/>} onClick={()=>view('fit')}/><Tooltip title={routePlannerLabel}><Button aria-label={routePlannerLabel} icon={<RouteNavIcon size={14}/>} onClick={()=>view('toggle_route_planner')}/></Tooltip></div>
    <span className="gallery-map-caption">{isEn ? 'Click a station to inspect or plan routes · Drag to pan & zoom' : '点站点查看或查路线 · 拖拽缩放'}</span>
  </div>;
}
