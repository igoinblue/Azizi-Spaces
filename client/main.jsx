import './style.css';
import { home, remember, forget } from './home.js';

const m = location.pathname.match(/^\/b\/([A-Za-z0-9]{22})\/?$/);
if (m) {
  window.EXCALIDRAW_ASSET_PATH = '/'; // must be set before Excalidraw loads
  import('./board.jsx').then(({ openBoard }) => openBoard(document.getElementById('app'), m[1], { remember, forget }));
} else home();
