import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';

// ルート要素を取得して React アプリケーションをマウントする
const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('ルート要素 (#root) が見つかりませんでした。');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
