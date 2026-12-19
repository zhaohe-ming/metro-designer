import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { captureVisitAcquisition } from './lib/acquisition';
import 'antd/dist/reset.css';
import './styles.css';
import './styles/transitLoader.css';

captureVisitAcquisition();

const root = ReactDOM.createRoot(
  document.getElementById('root') as HTMLElement
);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
