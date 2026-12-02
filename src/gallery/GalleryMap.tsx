import React, {useEffect,useMemo,useRef,useState} from 'react';
import {Button,Tooltip} from 'antd';
import {FullscreenOutlined,FullscreenExitOutlined,PlusOutlined,MinusOutlined,CompressOutlined} from '@ant-design/icons';
import Canvas from '../components/Canvas';
import {Graph} from './api';
import {AppAction} from '../lib/commandParser';
import {migrateLegacyGcj02MapToWgs84} from '../lib/coordTransform';
import {normalizeMapSettings} from '../types';
const noop=()=>{};
export default function GalleryMap({
  graph,
  id,
  language = 'zh-CN'
}: {
  graph: Graph;
  id: string;
  language?: 'zh-CN' | 'en-US';
}) {
  const isEn = language === 'en-US';
  const root=useRef<HTMLDivElement>(null);
  const [full,setFull]=useState(false),[command,setCommand]=useState<{seq:number;action:AppAction}|null>(null);
  const normalizedGraph=useMemo(()=>{
    const migrated=migrateLegacyGcj02MapToWgs84({
      stations:graph.stations||[],
      sections:graph.sections||[],
      mapSettings:normalizeMapSettings(graph.mapSettings)
    });
    return {...graph,stations:migrated.stations,sections:migrated.sections,mapSettings:migrated.mapSettings};
  },[graph]);
  useEffect(()=>{
    if(!full)return;
    const previous=document.body.style.overflow;document.body.style.overflow='hidden';
    const close=(event:KeyboardEvent)=>{if(event.key==='Escape')setFull(false);};
    window.addEventListener('keydown',close);
    return()=>{document.body.style.overflow=previous;window.removeEventListener('keydown',close);};
  },[full]);
  const view=(type:'zoom_in'|'zoom_out'|'fit')=>setCommand({seq:Date.now(),action:{type}});
  const fullscreenLabel = full
    ? (isEn ? 'Exit fullscreen' : '退出全屏')
    : (isEn ? 'Expand map' : '放大地图');
  return <div ref={root} className={`gallery-map${full?' gallery-map--full':''}`}>
    <Canvas {...normalizedGraph} language={language} documentKey={`public-${id}`} readOnly currentLineId={null} fitOnMount
      onAddStation={noop} onUpdateStation={noop} onAddStationToLine={noop} onRenameStation={noop}
      onDeleteSection={noop} onReorderStations={noop} onDeleteStation={noop} viewCommand={command}/>
    <div className="gallery-map-tools"><Tooltip title={fullscreenLabel}><Button aria-label={fullscreenLabel} icon={full?<FullscreenExitOutlined/>:<FullscreenOutlined/>} onClick={()=>setFull(!full)}/></Tooltip>
      <Button aria-label={isEn ? 'Zoom in' : '放大'} icon={<PlusOutlined/>} onClick={()=>view('zoom_in')}/><Button aria-label={isEn ? 'Zoom out' : '缩小'} icon={<MinusOutlined/>} onClick={()=>view('zoom_out')}/><Button aria-label={isEn ? 'Fit to network' : '适应线网'} icon={<CompressOutlined/>} onClick={()=>view('fit')}/></div>
    <span className="gallery-map-caption">{isEn ? 'Click a station to inspect · Drag to pan & zoom' : '点站点查看 · 拖拽缩放'}</span>
  </div>;
}
