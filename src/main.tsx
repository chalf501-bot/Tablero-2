import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Register service worker for PWA installability & static asset caching
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Non-fatal: app operates identically without SW
    });
  });
}

createRoot(document.getElementById('root')!).render(<App />);

// Fade out the initial splash screen smoothly once the app mounts
const splash = document.getElementById('pwa-splash');
if (splash) {
  window.requestAnimationFrame(() => {
    splash.classList.add('pwa-splash-hide');
    window.setTimeout(() => splash.remove(), 220);
  });
}
