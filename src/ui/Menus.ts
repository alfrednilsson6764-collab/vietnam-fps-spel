import type { Difficulty, GameSettings, GraphicsQuality, Settings, TimeOfDay } from '../core/Settings';

export interface MenuActions {
  /** Main menu: start the mission. */
  start(): void;
  /** Pause menu: back to the game. */
  resume(): void;
  /** Death screen: respawn at the last checkpoint. */
  checkpoint(): void;
  /** Restart the mission from the beginning (also "play again"). */
  restart(): void;
  /** Leave to the main menu. */
  mainMenu(): void;
}

export interface WinStats {
  time: number;
  kills: number;
  headshots: number;
  accuracy: number;
  deaths: number;
  difficulty: Difficulty;
}

type Screen = 'main' | 'pause' | 'settings' | 'controls' | 'death' | 'win' | 'none';

const el = <K extends keyof HTMLElementTagNameMap = 'div'>(cls: string, parent: HTMLElement, tag?: K, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag ?? 'div') as HTMLElementTagNameMap[K];
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  parent.appendChild(e);
  return e;
};

const DIFFICULTY_LABEL: Record<Difficulty, string> = { easy: 'Lätt', normal: 'Normal', hard: 'Svår' };
const QUALITY_LABEL: Record<GraphicsQuality, string> = { low: 'Låg', medium: 'Medel', high: 'Hög' };
const TIME_LABEL: Record<TimeOfDay, string> = { day: 'Dag', dusk: 'Skymning' };

const BRIEFING = [
  'Juni 1968. Du är spanare i en amerikansk infanteripluton och sätts av vid en landningszon i djungeln.',
  'Fienden håller vadstället över floden och har gjort en by bortom risfälten till förråd. Ta dig österut genom djungeln, slå ut ställningen vid floden, säkra byn och ta dig till hämtningsplatsen i nordost.',
  'Helikoptern väntar inte länge.',
];

const CONTROLS: [string, string][] = [
  ['W A S D', 'Gå'],
  ['Shift', 'Springa'],
  ['Mellanslag', 'Hoppa'],
  ['C / Ctrl', 'Huka (växla)'],
  ['Z', 'Ligga ned (växla)'],
  ['Q / E', 'Luta åt vänster / höger'],
  ['Vänster musknapp', 'Skjut'],
  ['Höger musknapp', 'Sikta (kikarsikte)'],
  ['R', 'Ladda om'],
  ['B', 'Byt eldläge'],
  ['1 – 5 / mushjul', 'Byt vapen'],
  ['G', 'Kasta handgranat'],
  ['F', 'Hämta ammunition'],
  ['Esc / P', 'Paus'],
  ['F3', 'Bildfrekvens och felsökning'],
];

/**
 * All full-screen menus: main menu with briefing, pause, settings, controls, the death screen's
 * buttons and the mission debrief. Pure DOM; the game decides when each one is shown.
 */
export class Menus {
  readonly root: HTMLElement;
  private screen: Screen = 'none';
  /** Where "back" from settings/controls returns to. */
  private back: Screen = 'main';
  private readonly screens = new Map<Screen, HTMLElement>();
  private readonly winStats: HTMLElement;
  private readonly startQuality: GraphicsQuality;

  constructor(
    container: HTMLElement,
    private readonly settings: Settings,
    private readonly actions: MenuActions,
  ) {
    this.root = el('menus', container);
    this.startQuality = settings.values.graphics;
    this.buildMain();
    this.buildPause();
    this.buildSettings();
    this.buildControls();
    this.buildDeath();
    this.winStats = this.buildWin();
    this.show('none');
  }

  get current(): Screen {
    return this.screen;
  }

  show(screen: Screen): void {
    this.screen = screen;
    for (const [k, node] of this.screens) node.classList.toggle('show', k === screen);
    this.root.classList.toggle('active', screen !== 'none');
    this.root.classList.toggle('dim', screen === 'pause' || screen === 'settings' || screen === 'controls');
  }

  showWin(stats: WinStats): void {
    const m = Math.floor(stats.time / 60);
    const sec = Math.floor(stats.time % 60);
    const rows: [string, string][] = [
      ['Tid', `${m}:${String(sec).padStart(2, '0')}`],
      ['Nedkämpade fiender', String(stats.kills)],
      ['Huvudskott', String(stats.headshots)],
      ['Träffsäkerhet', `${stats.accuracy} %`],
      ['Omstarter från kontrollpunkt', String(stats.deaths)],
      ['Svårighetsgrad', DIFFICULTY_LABEL[stats.difficulty]],
    ];
    this.winStats.replaceChildren();
    for (const [k, v] of rows) {
      const row = el('stat-row', this.winStats);
      el('stat-key', row, 'span', k);
      el('stat-val', row, 'span', v);
    }
    this.show('win');
  }

  // ---------------------------------------------------------------- builders

  private screenEl(id: Screen, cls: string): HTMLElement {
    const node = el(`menu-screen ${cls}`, this.root);
    this.screens.set(id, node);
    return node;
  }

  private button(parent: HTMLElement, label: string, fn: () => void, primary = false): HTMLButtonElement {
    const b = el(primary ? 'menu-btn primary' : 'menu-btn', parent, 'button', label);
    b.type = 'button';
    b.addEventListener('click', (e) => {
      e.preventDefault();
      fn();
    });
    return b;
  }

  private buildMain(): void {
    const s = this.screenEl('main', 'menu-main');
    const col = el('menu-col', s);
    el('menu-title', col, 'h1', 'DELTA 68');
    el('menu-sub', col, 'div', 'Vietnam · juni 1968 · påhittat uppdrag');
    const brief = el('menu-briefing', col);
    el('brief-head', brief, 'div', 'Order');
    for (const p of BRIEFING) el('brief-p', brief, 'p', p);
    const buttons = el('menu-buttons', col);
    this.button(buttons, 'Starta uppdraget', () => this.actions.start(), true);
    this.button(buttons, 'Inställningar', () => this.open('settings', 'main'));
    this.button(buttons, 'Kontroller', () => this.open('controls', 'main'));
    el('menu-foot', col, 'div', 'Alla personer, enheter och händelser i spelet är påhittade.');
  }

  private buildPause(): void {
    const s = this.screenEl('pause', 'menu-pause');
    const card = el('menu-card', s);
    el('menu-heading', card, 'h2', 'Paus');
    const buttons = el('menu-buttons', card);
    this.button(buttons, 'Fortsätt', () => this.actions.resume(), true);
    this.button(buttons, 'Inställningar', () => this.open('settings', 'pause'));
    this.button(buttons, 'Kontroller', () => this.open('controls', 'pause'));
    this.button(buttons, 'Starta om uppdraget', () => this.actions.restart());
    this.button(buttons, 'Avsluta till huvudmenyn', () => this.actions.mainMenu());
  }

  private open(screen: Screen, from: Screen): void {
    this.back = from;
    this.show(screen);
  }

  private buildSettings(): void {
    const s = this.screenEl('settings', 'menu-settings');
    const card = el('menu-card wide', s);
    el('menu-heading', card, 'h2', 'Inställningar');
    const grid = el('settings-grid', card);
    const v = this.settings.values;

    const section = (title: string): void => {
      el('settings-section', grid, 'div', title);
    };
    const row = (label: string): HTMLElement => {
      const r = el('settings-row', grid);
      el('settings-label', r, 'span', label);
      return el('settings-control', r);
    };
    const choice = <T extends string>(label: string, options: Record<T, string>, value: T, apply: (v: T) => void): void => {
      const c = row(label);
      const buttons: HTMLButtonElement[] = [];
      for (const key of Object.keys(options) as T[]) {
        const b = el('seg-btn', c, 'button', options[key]);
        b.type = 'button';
        b.classList.toggle('on', key === value);
        b.addEventListener('click', () => {
          for (const o of buttons) o.classList.toggle('on', o === b);
          apply(key);
        });
        buttons.push(b);
      }
    };
    const slider = (label: string, key: keyof GameSettings, min: number, max: number, step: number, fmt: (n: number) => string): void => {
      const c = row(label);
      const input = el('slider', c, 'input');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(v[key]);
      const out = el('slider-val', c, 'span', fmt(Number(v[key])));
      input.addEventListener('input', () => {
        const n = Number(input.value);
        out.textContent = fmt(n);
        this.settings.update({ [key]: n } as Partial<GameSettings>);
      });
    };
    const toggle = (label: string, key: 'invertY' | 'rain' | 'showFps'): void => {
      choice(label, { off: 'Av', on: 'På' }, v[key] ? 'on' : 'off', (x) => this.settings.update({ [key]: x === 'on' }));
    };

    section('Spel');
    choice('Svårighetsgrad', DIFFICULTY_LABEL, v.difficulty, (d) => this.settings.update({ difficulty: d }));
    choice('Tid på dygnet', TIME_LABEL, v.timeOfDay, (t) => this.settings.update({ timeOfDay: t }));
    toggle('Regn', 'rain');
    section('Grafik');
    choice('Grafikkvalitet', QUALITY_LABEL, v.graphics, (q) => {
      this.settings.update({ graphics: q });
      note.classList.toggle('show', q !== this.startQuality);
    });
    const note = el('settings-note', grid);
    el('', note, 'span', 'Ny grafikkvalitet används efter omladdning. ');
    this.button(note, 'Ladda om nu', () => window.location.reload());
    slider('Synfält', 'fov', 60, 100, 1, (n) => `${n}°`);
    toggle('Visa bildfrekvens', 'showFps');
    section('Kontroll');
    slider('Muskänslighet', 'sensitivity', 0.2, 3, 0.05, (n) => n.toFixed(2));
    toggle('Invertera Y-led', 'invertY');
    section('Ljud');
    slider('Huvudvolym', 'masterVolume', 0, 1, 0.01, (n) => `${Math.round(n * 100)} %`);
    slider('Effekter', 'effectsVolume', 0, 1, 0.01, (n) => `${Math.round(n * 100)} %`);
    slider('Miljöljud', 'ambienceVolume', 0, 1, 0.01, (n) => `${Math.round(n * 100)} %`);

    const buttons = el('menu-buttons row', card);
    this.button(buttons, 'Tillbaka', () => this.show(this.back), true);
  }

  private buildControls(): void {
    const s = this.screenEl('controls', 'menu-controls');
    const card = el('menu-card wide', s);
    el('menu-heading', card, 'h2', 'Kontroller');
    const table = el('controls-table', card);
    for (const [key, action] of CONTROLS) {
      const r = el('controls-row', table);
      el('key', r, 'span', key);
      el('action', r, 'span', action);
    }
    el('menu-hint', card, 'div', 'Klicka i spelet för att låsa muspekaren. Esc släpper den och pausar.');
    const buttons = el('menu-buttons row', card);
    this.button(buttons, 'Tillbaka', () => this.show(this.back), true);
  }

  private buildDeath(): void {
    const s = this.screenEl('death', 'menu-death');
    const buttons = el('menu-buttons', s);
    this.button(buttons, 'Fortsätt från kontrollpunkt', () => this.actions.checkpoint(), true);
    this.button(buttons, 'Starta om uppdraget', () => this.actions.restart());
    this.button(buttons, 'Avsluta till huvudmenyn', () => this.actions.mainMenu());
  }

  private buildWin(): HTMLElement {
    const s = this.screenEl('win', 'menu-win');
    const card = el('menu-card', s);
    el('menu-kicker', card, 'div', 'Hämtning bekräftad');
    el('menu-heading big', card, 'h2', 'Uppdraget slutfört');
    el('menu-sub', card, 'div', 'Du tog dig ut ur djungeln.');
    const stats = el('win-stats', card);
    const buttons = el('menu-buttons', card);
    this.button(buttons, 'Spela igen', () => this.actions.restart(), true);
    this.button(buttons, 'Huvudmeny', () => this.actions.mainMenu());
    return stats;
  }
}
