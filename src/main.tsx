import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { start } from './store.ts';
import './styles.css';

start().finally(() => createRoot(document.getElementById('root')!).render(<App />));
