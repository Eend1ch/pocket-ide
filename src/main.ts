import { mount } from 'svelte';
import './styles/tokens.css';
import './styles/global.css';
import App from './App.svelte';

const target = document.getElementById('app');
if (!target) {
  throw new Error('PocketIDE mount target #app was not found in DOM.');
}

// Enable WebKit :active press states on touch devices (passive so scrolling stays smooth).
document.addEventListener('touchstart', () => {}, { passive: true });

const app = mount(App, { target });

export default app;
