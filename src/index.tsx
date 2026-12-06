import React from 'react';
import ReactDOM from 'react-dom/client';
import { Spin } from 'antd';
import App from './App';
import { TransitTrackGlyph } from './components/TransitLoader';
import 'antd/dist/reset.css';
import './styles.css';
import './styles/transitLoader.css';

// 全局统一替换 Ant Design 默认四点蓝圈 Spin，避免任何隐式/组件内部加载态漏出旧蓝圈
Spin.setDefaultIndicator(<TransitTrackGlyph size="sm" />);

const root = ReactDOM.createRoot(
  document.getElementById('root') as HTMLElement
);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
