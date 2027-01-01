import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AppUpdateNotifier } from './components/AppUpdateNotifier.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <>
    <AppUpdateNotifier />
    <App />
  </>
);
