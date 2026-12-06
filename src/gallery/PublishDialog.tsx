import React,{useEffect,useState} from 'react';
import {Modal,Input,Select,Radio,Checkbox,Button,Slider,Alert,message} from 'antd';
import TransitLoader from '../components/TransitLoader';
import {gallery,Metadata,Work,GalleryUser,getCategoryNames} from './api';
const defaults:Metadata={title:'',description:'',city:'',category:'fictional',allowFork:false,includeNotes:false,coverCrop:{zoom:1,x:0,y:0}};
const localizeApiError = (msg: string | undefined, isEn: boolean): string => {
  if (!msg) return isEn ? 'Request failed. Please try again.' : '加载失败，请重试';
  if (!isEn) return msg;
  if (msg === '封面加载失败') return 'Failed to load cover preview';
  if (msg === '加载失败，请重试') return 'Failed to load. Please try again.';
  return msg;
};
export default function PublishDialog({
  source,
  user,
  onClose,
  onDone,
  language = 'zh-CN'
}:{
  source:{id:string;name:string;work?:Work}|null;
  user:GalleryUser|null;
  onClose:()=>void;
  onDone:()=>void;
  language?:'zh-CN'|'en-US';
}){
  const isEn = language === 'en-US';
  const catNames = getCategoryNames(language);
  const [form,setForm]=useState<Metadata>(defaults),[cover,setCover]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[adjust,setAdjust]=useState(false);
  useEffect(()=>{if(!source)return;setForm(source.work?{...defaults,...source.work,includeNotes:false,coverCrop:source.work.coverCrop||defaults.coverCrop}:{...defaults,title:source.name});setError('');setCover('');setAdjust(false);},[source]);
  const sourceId=source?.id;
  useEffect(()=>{
    if(!sourceId)return;const controller=new AbortController();let url='';setLoading(true);
    const timeout=window.setTimeout(()=>{gallery.preview(sourceId,{...defaults,coverCrop:form.coverCrop},controller.signal).then(blob=>{url=URL.createObjectURL(blob);setCover(url);setError('');}).catch(e=>{if(e.name!=='AbortError')setError(localizeApiError(e.message, isEn));}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});},240);
    return()=>{controller.abort();clearTimeout(timeout);if(url)URL.revokeObjectURL(url);};
  },[sourceId,form.coverCrop,isEn]);
  const patch=(value:Partial<Metadata>)=>setForm(prev=>({...prev,...value}));
  async function submit(){
    if(!source||!form.title.trim()){setError(isEn ? 'Please enter a work title' : '请填写作品标题');return;}
    if(!cover||error){setError(error||(isEn ? 'Please wait for the cover preview to finish loading' : '请等待封面加载完成'));return;}
    setBusy(true);
    try{
      await gallery.submit(source.id,form,source.work);
      message.success(isEn ? 'Submitted for review. Track progress in My Works.' : '已提交审核，可在我的作品中查看进度');
      onDone();
      onClose();
    }catch(e:any){setError(localizeApiError(e.message, isEn));}finally{setBusy(false);}
  }
  return <Modal open={!!source} onCancel={onClose} footer={null} width={1020} className="gallery-publish" title={<h2>{isEn ? 'Publish to Gallery' : '发布到作品广场'}</h2>} destroyOnHidden>
    <div className="gallery-publish-grid"><div className="gallery-publish-fields">
      <label>{isEn ? 'Title' : '作品标题'}<Input value={form.title} maxLength={60} onChange={e=>patch({title:e.target.value})}/></label>
      <div className="gallery-two-fields"><label>{isEn ? 'Category' : '作品类型'}<Select value={form.category} onChange={category=>patch({category})} options={Object.entries(catNames).map(([value,label])=>({value,label}))}/></label><label>{isEn ? 'City' : '城市名称'} <span>{isEn ? 'Optional' : '选填'}</span><Input value={form.city} maxLength={40} onChange={e=>patch({city:e.target.value})}/></label></div>
      <label>{isEn ? 'Description' : '作品简介'}<Input.TextArea value={form.description} maxLength={800} rows={4} showCount onChange={e=>patch({description:e.target.value})} placeholder={isEn ? 'Describe your transit network and design ideas' : '介绍你的线网和设计想法'}/></label>
      <fieldset><legend>{isEn ? 'Permissions' : '使用权限'}</legend><Radio.Group value={form.allowFork} onChange={e=>patch({allowFork:e.target.value})}><Radio value={false}>{isEn ? 'Showcase only' : '仅供展示'}</Radio><Radio value={true}>{isEn ? 'Allow remixing' : '允许复制再创作'}</Radio></Radio.Group><p>{isEn ? 'Remixes preserve the original title, author, and source link.' : '复制将保留原作名称、作者和来源链接。'}</p></fieldset>
      <fieldset><legend>{isEn ? 'Public content' : '公开内容'}</legend><Checkbox checked disabled>{isEn ? 'Lines, stations, and station names' : '线路、站点与站名'}</Checkbox><Checkbox checked={form.includeNotes} onChange={e=>patch({includeNotes:e.target.checked})}>{isEn ? 'Include station notes' : '包含站点备注'}</Checkbox><p>{isEn ? 'Displays your username, avatar, and selected data. Your private draft stays separate.' : '公开展示昵称、头像与所选内容。私人原稿独立保存。'}</p></fieldset>
    </div><div className="gallery-cover-preview"><h3>{isEn ? 'Cover preview' : '封面预览'}</h3><div className="gallery-cover-frame">{cover?<img src={cover} alt={isEn ? 'Work cover preview' : '作品封面预览'}/>:loading?<TransitLoader variant="stage" compact label={isEn ? 'Generating cover preview…' : '正在生成线网封面…'}/>:<span>{isEn ? 'Cover not loaded yet' : '封面暂未加载'}</span>}</div>
      <Button type="link" onClick={()=>setAdjust(!adjust)}>{isEn ? 'Adjust cover crop' : '调整封面取景'}</Button>
      {adjust?<div className="gallery-crop"><label>{isEn ? 'Zoom' : '放大'}<Slider min={1} max={3} step={.05} value={form.coverCrop.zoom} onChange={zoom=>patch({coverCrop:{...form.coverCrop,zoom}})}/></label><label>{isEn ? 'Horizontal offset' : '水平位置'}<Slider min={-1} max={1} step={.02} value={form.coverCrop.x} onChange={x=>patch({coverCrop:{...form.coverCrop,x}})}/></label><label>{isEn ? 'Vertical offset' : '垂直位置'}<Slider min={-1} max={1} step={.02} value={form.coverCrop.y} onChange={y=>patch({coverCrop:{...form.coverCrop,y}})}/></label></div>:null}
      <h3>{form.title||(isEn ? 'Untitled work' : '作品标题')}</h3><p>{user?.username||(isEn ? 'Transit designer' : '线网设计者')} · {catNames[form.category]}</p><small>{isEn ? 'Cover generated from your latest saved map' : '封面由当前保存的线网生成'}</small>
    </div></div>
    {error?<Alert type="error" showIcon message={error}/>:null}
    <div className="gallery-modal-footer"><span>{isEn ? 'Published publicly once approved after review.' : '提交后审核，通过后公开展示。'}</span><div><Button onClick={onClose}>{isEn ? 'Cancel' : '取消'}</Button><Button type="primary" loading={busy} disabled={loading} onClick={()=>void submit()}>{isEn ? 'Submit for review' : '提交审核'}</Button></div></div>
  </Modal>;
}
