/**
 * Keyboard/mouse state with pointer lock. Systems poll it each frame; one-shot "pressed" states are
 * cleared by `endFrame()`.
 */
export type Action =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'jump'
  | 'sprint'
  | 'crouch'
  | 'prone'
  | 'leanLeft'
  | 'leanRight'
  | 'reload'
  | 'interact'
  | 'grenade'
  | 'weapon1'
  | 'weapon2'
  | 'weapon3'
  | 'weapon4'
  | 'weapon5'
  | 'pause'
  | 'debug'
  | 'fireMode'
  | 'support'
  | 'scoreboard';

const DEFAULT_BINDINGS: Record<Action, string[]> = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  // Not Ctrl: Ctrl+W would close the browser tab while walking.
  crouch: ['KeyC'],
  prone: ['KeyZ'],
  leanLeft: ['KeyQ'],
  leanRight: ['KeyE'],
  reload: ['KeyR'],
  interact: ['KeyF'],
  grenade: ['KeyG'],
  weapon1: ['Digit1'],
  weapon2: ['Digit2'],
  weapon3: ['Digit3'],
  weapon4: ['Digit4'],
  weapon5: ['Digit5'],
  pause: ['Escape', 'KeyP'],
  debug: ['F3', 'Backquote'],
  fireMode: ['KeyB'],
  // War mode: call artillery, hold for the scoreboard.
  support: ['KeyV'],
  scoreboard: ['Tab'],
};

export class Input {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  private readonly codeToActions = new Map<string, Action[]>();
  private mouseDX = 0;
  private mouseDY = 0;
  private wheel = 0;
  private readonly mouseDown = [false, false, false];
  private readonly mousePressed = [false, false, false];
  private locked = false;
  /** Called when pointer lock is lost without the game requesting it (e.g. Esc pressed). */
  onPointerLockLost: (() => void) | null = null;

  constructor(private readonly element: HTMLElement) {
    for (const [action, codes] of Object.entries(DEFAULT_BINDINGS) as [Action, string[]][]) {
      for (const code of codes) {
        const list = this.codeToActions.get(code) ?? [];
        list.push(action);
        this.codeToActions.set(code, list);
      }
    }
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('mousedown', this.onMouseDown);
    document.addEventListener('mouseup', this.onMouseUp);
    document.addEventListener('wheel', this.onWheel, { passive: true });
    document.addEventListener('pointerlockchange', this.onLockChange);
    document.addEventListener('contextmenu', (e) => {
      if (this.locked) e.preventDefault();
    });
  }

  get isLocked(): boolean {
    return this.locked;
  }

  async lock(): Promise<void> {
    if (document.pointerLockElement === this.element) return;
    try {
      await this.element.requestPointerLock({ unadjustedMovement: true });
    } catch {
      // Some platforms do not support unadjusted movement; retry with the default.
      try {
        await this.element.requestPointerLock();
      } catch (err) {
        console.warn('Pointer lock failed', err);
      }
    }
  }

  unlock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  isDown(action: Action): boolean {
    const codes = DEFAULT_BINDINGS[action];
    for (const c of codes) if (this.down.has(c)) return true;
    return false;
  }

  wasPressed(action: Action): boolean {
    const codes = DEFAULT_BINDINGS[action];
    for (const c of codes) if (this.pressed.has(c)) return true;
    return false;
  }

  /** 0 = left, 1 = middle, 2 = right */
  isMouseDown(button: 0 | 1 | 2): boolean {
    return this.mouseDown[button] ?? false;
  }

  wasMousePressed(button: 0 | 1 | 2): boolean {
    return this.mousePressed[button] ?? false;
  }

  /** Test hook: presses or releases a mouse button without pointer lock. */
  simulateMouse(button: 0 | 1 | 2, down: boolean): void {
    if (down && !this.mouseDown[button]) this.mousePressed[button] = true;
    this.mouseDown[button] = down;
  }

  /** Test hook: adds mouse movement without pointer lock. */
  simulateMove(dx: number, dy: number): void {
    this.mouseDX += dx;
    this.mouseDY += dy;
  }

  consumeMouseDelta(): { dx: number; dy: number } {
    const d = { dx: this.mouseDX, dy: this.mouseDY };
    this.mouseDX = 0;
    this.mouseDY = 0;
    return d;
  }

  consumeWheel(): number {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }

  endFrame(): void {
    this.pressed.clear();
    this.mousePressed[0] = this.mousePressed[1] = this.mousePressed[2] = false;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (this.codeToActions.has(e.code) && this.locked) e.preventDefault();
    if (e.code === 'F3') e.preventDefault();
    if (!e.repeat) this.pressed.add(e.code);
    this.down.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.down.clear();
    this.mouseDown[0] = this.mouseDown[1] = this.mouseDown[2] = false;
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (!this.locked) return;
    // Guard against occasional huge spikes some browsers report right after locking.
    if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
    this.mouseDX += e.movementX;
    this.mouseDY += e.movementY;
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (!this.locked) return;
    if (e.button >= 0 && e.button <= 2) {
      this.mouseDown[e.button] = true;
      this.mousePressed[e.button] = true;
    }
  };

  private readonly onMouseUp = (e: MouseEvent): void => {
    if (e.button >= 0 && e.button <= 2) this.mouseDown[e.button] = false;
  };

  private readonly onWheel = (e: WheelEvent): void => {
    if (this.locked) this.wheel += Math.sign(e.deltaY);
  };

  private readonly onLockChange = (): void => {
    const wasLocked = this.locked;
    this.locked = document.pointerLockElement === this.element;
    if (!this.locked) {
      this.onBlur();
      if (wasLocked) this.onPointerLockLost?.();
    }
  };
}
