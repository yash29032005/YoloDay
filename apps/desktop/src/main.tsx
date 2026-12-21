import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import ScreensaverOverlay from './ScreensaverOverlay';
import './styles/index.css';

// The screensaver overlay runs in its own Tauri window loading
// index.html#/screensaver (see src-tauri/src/overlay.rs).
const isScreensaverWindow = window.location.hash.startsWith('#/screensaver');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isScreensaverWindow ? <ScreensaverOverlay /> : <App />}
  </StrictMode>,
);
