import { Game } from './Game.js';

const game = new Game();
game.boot().catch((e) => {
  console.error(e);
  const t = document.querySelector('.ld-text');
  if (t) t.textContent = 'This browser could not start WebGL. Try a recent desktop Chrome, Edge or Firefox.';
});
