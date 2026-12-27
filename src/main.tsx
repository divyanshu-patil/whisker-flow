import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { restore } from './store.ts';
import './styles.css';

restore().finally(() => createRoot(document.getElementById('root')!).render(<App />));
