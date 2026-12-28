import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { start } from './store.ts';
import './styles.css';

start().finally(() => createRoot(document.getElementById('root')!).render(<App />));
import('mediabunny').catch(() => {}); // fetched now and kept, so a render still works if the app is updated or its server stops
