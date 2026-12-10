import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { Widget } from './components/Widget';
import { applyTheme } from './lib/theme';
import './styles.css';

// Resolve the system theme before first paint; App/Widget refine it from
// the saved preference once settings load.
applyTheme('system');

const root = document.getElementById('root');
if (!root) throw new Error('Root element missing');

// The desktop widget is the same bundle loaded in a second, transparent Tauri
// window. Keeping it on the same document means it shares the cached feed and
// styles without a second Vite entry point or a second CSP.
const isWidget = new URLSearchParams(window.location.search).get('widget') === '1';
if (isWidget) {
  document.documentElement.classList.add('widget-mode');
  document.body.classList.add('widget-mode');
}

createRoot(root).render(
  <StrictMode>{isWidget ? <Widget /> : <App />}</StrictMode>,
);
