import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import './styles/index.css';
import { installNativeContextMenuSuppression } from './utils/nativeContextMenu.ts';

// Covered surfaces open their own app menu; this keeps the remaining chrome
// from showing the embedded browser's Back/Reload/Print menu.
installNativeContextMenuSuppression();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
