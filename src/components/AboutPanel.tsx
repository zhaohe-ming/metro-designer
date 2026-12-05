import React from 'react';
import { Button } from 'antd';
import { MailOutlined, MessageOutlined, UserOutlined } from '@ant-design/icons';
import { androidVersion } from '../lib/androidClient';
import { desktopVersion } from '../lib/desktopClient';
import DraggableModal from './DraggableModal';

interface AboutPanelProps {
  open?: boolean;
  language: 'zh-CN' | 'en-US';
  onClose: () => void;
  onOpenProfile: () => void;
  onOpenFeedback?: () => void;
}

const AboutPanel: React.FC<AboutPanelProps> = ({ open = true, language, onClose, onOpenProfile, onOpenFeedback }) => {
  const en = language === 'en-US';
  return <DraggableModal open={open} title={en ? 'About TransitCanvas' : '关于我们'} onCancel={onClose}
    width={560} className="metro-about" footer={<Button onClick={onClose}>{en ? 'Close' : '关闭'}</Button>}>
    <div className="metro-about__brand"><img src="/favicon.svg" alt="" width={40} height={40} />
      <div><h2>TransitCanvas</h2><p>{en ? 'Design and simulate a city transit network, one line at a time.' : '轨道工坊 · 从一条线路开始，构筑整座城市的轨道交通。'}</p></div></div>
    <p className="metro-about__intro">{en ? 'Draw lines, sculpt light cities, simulate timetables, and export maps and animated demos.' : '多制式线网绘制、轻城市造景、快慢车运行图推演，导出高清矢量图与动态演进视频。'}</p>
    <dl className="metro-about__versions">
      <div><dt>{en ? 'Platform' : '当前平台'}</dt><dd>{androidVersion ? 'Android' : desktopVersion ? 'Windows' : (en ? 'Web' : '网页版')}</dd></div>
      {(androidVersion || desktopVersion) && <div><dt>{en ? 'App version' : '客户端版本'}</dt><dd>v{androidVersion || desktopVersion}</dd></div>}
      <div><dt>{en ? 'Web update' : '网页更新'}</dt><dd>2026-12-03</dd></div>
    </dl>
    <details className="metro-about__changes"><summary>{en ? 'What’s new' : '更新记录'}</summary>
      <ul><li>{en ? '6 classic city map styles and 6 per-line track styles (National Rail, HSR, Suburban, Tram, Planned), plus upgraded mega-city gallery seeds and single-line signage.' : '新增 6 套世界经典视觉风格与 6 种单线轨道制式（国铁/高铁/城际/轻轨/规划虚线），5 座官方特大城市广场线网与单线导视图同步升级。'}</li>
        <li>{en ? 'Pro Ops ridership forecasting engine with congestion diagnosis, section heatmaps, and smoother tab transitions.' : '专业运营新增客流预测引擎、断面满载率热力与换乘压力诊断，优化大线网切换与动效流畅度。'}</li>
        <li>{en ? 'Unified lightweight modal animations, faster large-network tool switching, and refreshed desktop & Android clients.' : '统一全站弹窗动效与无模糊轻盈遮罩，大线网工具切换零重绘，同步更新双端客户端。'}</li></ul></details>
    <nav className="metro-about__links" aria-label={en ? 'Product information' : '产品信息'}>
      <a href="/privacy.html" target="_blank" rel="noopener noreferrer">{en ? 'Privacy & data' : '隐私与数据说明'}<span aria-hidden="true">↗</span></a>
      <a href="/terms.html" target="_blank" rel="noopener noreferrer">{en ? 'Terms & your work' : '用户协议与作品说明'}<span aria-hidden="true">↗</span></a>
      <a href="/third-party.html" target="_blank" rel="noopener noreferrer">{en ? 'Third-party services & licenses' : '第三方服务与开源许可'}<span aria-hidden="true">↗</span></a>
      {onOpenFeedback ? (
        <button type="button" onClick={onOpenFeedback}>
          <span><MessageOutlined /> {en ? 'Feedback Center' : '反馈中心（报错与建议）'}</span>
          <span aria-hidden="true">→</span>
        </button>
      ) : null}
      <button type="button" onClick={onOpenProfile}><span><UserOutlined /> {en ? 'Account & data' : '账号与数据'}</span><span aria-hidden="true">→</span></button>
    </nav>
    <div className="metro-about__contact"><MailOutlined /><a href="mailto:3855166698@qq.com">3855166698@qq.com</a></div>
    <p className="metro-about__foot">{en ? 'For account deletion or data requests, contact us using your registered email.' : '账号注销、数据导出或删除申请，可通过注册邮箱联系。'}</p>
    <p className="metro-about__foot">© 2026 TransitCanvas · 轨道工坊</p>
  </DraggableModal>;
};

export default AboutPanel;
