import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { AppThemeProvider } from './contexts/ThemeContext';
import './styles/app.css';
import App from './App';

try {
  ReactDOM.createRoot(document.getElementById('root')).render(
    <AppThemeProvider>
      <HashRouter>
        <App />
      </HashRouter>
    </AppThemeProvider>
  );
} catch (e) {
  console.error('RENDER ERROR:', e.message, e.stack);
}
