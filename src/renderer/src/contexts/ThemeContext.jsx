import React, { createContext, useContext, useState, useLayoutEffect } from 'react';

const ThemeCtx = createContext();
export function useThemeMode() { return useContext(ThemeCtx); }

const prefersDark = () => {
  try {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches || false;
  } catch (e) {
    return false;
  }
};

function getInitialMode() {
  try {
    const saved = localStorage.getItem('themeMode');
    if (saved === 'dark' || saved === 'light') return saved === 'dark';
  } catch (e) {}
  // No explicit choice yet: follow the OS instead of forcing light.
  return prefersDark();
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
  // useLayoutEffect applies the attribute before the first paint, so a dark
  // user no longer sees a light flash on launch.
  useLayoutEffect(() => {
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
