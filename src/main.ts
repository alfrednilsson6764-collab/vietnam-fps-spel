import './ui/styles.css';
import { Game } from './game/Game';

async function main(): Promise<void> {
  const app = document.getElementById('app');
  if (!app) throw new Error('#app saknas');
  const game = new Game(app);
  const params = new URLSearchParams(window.location.search);
  if (params.has('debug')) (window as unknown as { __game: Game }).__game = game;
  await game.init();
  game.start();
  // Automated tests start the mission straight away without pointer lock.
  if (params.has('autoplay')) {
    const war = params.get('war');
    if (war === 'us' || war === 'nva') game.playWarUnlocked(war);
    else game.playUnlocked();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  document.body.textContent = `Kunde inte starta spelet: ${String(err)}`;
});
