import React, { createContext, useContext, useState, useEffect } from 'react';

const ThemeCtx = createContext();
export function useThemeMode() { return useContext(ThemeCtx); }

function getInitialMode() {
  try {
    const saved = localStorage.getItem('themeMode');
    if (saved === 'dark' || saved === 'light') return saved === 'dark';
  } catch (e) {}
  return false;
}

function applyMode(dark) {
  try {
    localStorage.setItem('themeMode', dark ? 'dark' : 'light');
  } catch (e) {}
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  try {
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  } catch (e) {}
}

export function AppThemeProvider({ children }) {
  const [darkMode, setDarkModeState] = useState(getInitialMode);
  // Apply immediately on mount (prevents light flash) and on every change
  useEffect(() => {
    applyMode(darkMode);
  }, [darkMode]);
  const setDarkMode = (v) => {
    setDarkModeState((prev) => {
      const next = typeof v === 'function' ? v(prev) : Boolean(v);
      return next;
    });
  };
  const toggleDarkMode = () => setDarkModeState((prev) => !prev);
  return <ThemeCtx.Provider value={{ darkMode, setDarkMode, toggleDarkMode }}>{children}</ThemeCtx.Provider>;
}
