import './ui/styles.css';
import { Game } from './game/Game';

async function main(): Promise<void> {
  const app = document.getElementById('app');
  if (!app) throw new Error('#app saknas');
  const game = new Game(app);
  await game.init();
  game.start();
  const params = new URLSearchParams(window.location.search);
  if (params.has('debug')) (window as unknown as { __game: Game }).__game = game;
  if (params.has('autoplay')) {
    game.playUnlocked();
    return;
  }
  const overlay = document.createElement('div');
  overlay.className = 'click-to-play';
  overlay.textContent = 'Klicka för att spela';
  app.appendChild(overlay);
  overlay.addEventListener('click', () => {
    void game.play().then(() => overlay.remove());
  });
}

main().catch((err: unknown) => {
  console.error(err);
  document.body.textContent = `Kunde inte starta spelet: ${String(err)}`;
});
