import iconBlue from '../assets/brand/icon-blue-gradient.png';
import iconDark from '../assets/brand/icon-dark-blue.png';
import iconNavy from '../assets/brand/icon-navy.png';
import iconLight from '../assets/brand/icon-light.png';
import iconMono from '../assets/brand/icon-monochrome.png';
import logoMain from '../assets/brand/logo-main.png';
import logoMark from '../assets/brand/logo-mark.png';

export const BRAND_ICON_SCHEMES = [
  {
    id: 'blue-gradient',
    name: 'Electric Blue',
    description: 'Vibrant blue gradient with white emblem',
    icon: iconBlue,
  },
  {
    id: 'dark-blue',
    name: 'Dark Slate',
    description: 'Dark charcoal with glowing electric-blue emblem',
    icon: iconDark,
  },
  {
    id: 'navy',
    name: 'Midnight Navy',
    description: 'Deep royal navy with crisp white emblem',
    icon: iconNavy,
  },
  {
    id: 'light',
    name: 'Minimal Light',
    description: 'Clean light squircle with dark obsidian emblem',
    icon: iconLight,
  },
  {
    id: 'monochrome',
    name: 'Pitch Black',
    description: 'Pitch black squircle with pure white emblem',
    icon: iconMono,
  },
];

export const BRAND_ICONS = {
  'blue-gradient': iconBlue,
  'dark-blue': iconDark,
  navy: iconNavy,
  light: iconLight,
  monochrome: iconMono,
};

export { logoMain, logoMark };

export function getActiveBrandIcon() {
  const scheme = (typeof localStorage !== 'undefined' && localStorage.getItem('invoixAppIcon')) || 'blue-gradient';
  return BRAND_ICONS[scheme] || iconBlue;
}
