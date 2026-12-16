/** Simple loading overlay with a progress bar. */
export class LoadingScreen {
  private readonly el: HTMLDivElement;
  private readonly bar: HTMLDivElement;
  private readonly label: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'loading-screen';
    this.el.innerHTML = `
      <div class="loading-inner">
        <div class="loading-title">DELTA 68</div>
        <div class="loading-sub">Quang Tri-provinsen · juni 1968 · påhittat uppdrag</div>
        <div class="loading-bar"><div class="loading-fill"></div></div>
        <div class="loading-label">Förbereder…</div>
      </div>`;
    parent.appendChild(this.el);
    this.bar = this.el.querySelector('.loading-fill') as HTMLDivElement;
    this.label = this.el.querySelector('.loading-label') as HTMLDivElement;
  }

  set(fraction: number, label: string): void {
    this.bar.style.width = `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
    this.label.textContent = label;
  }

  hide(): void {
    this.el.classList.add('hidden');
    window.setTimeout(() => this.el.remove(), 800);
  }
}
