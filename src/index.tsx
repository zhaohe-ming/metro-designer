import React from 'react';
import ReactDOM from 'react-dom/client';
import { Spin } from 'antd';
import App from './App';
import { TransitTrackGlyph } from './components/TransitLoader';
import 'antd/dist/reset.css';
import './styles.css';
import './styles/transitLoader.css';

// 全局统一 Ant Design Spin 为经典蓝圈，确保全站所有加载指示器风格一致
Spin.setDefaultIndicator(<TransitTrackGlyph size="sm" />);

const root = ReactDOM.createRoot(
  document.getElementById('root') as HTMLElement
);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
