import 'maplibre-gl/dist/maplibre-gl.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { installHeadlessApi } from './headless';

if (new URLSearchParams(location.search).has('headless')) {
  installHeadlessApi();
} else {
  createRoot(document.getElementById('root')!).render(<App />);
}
