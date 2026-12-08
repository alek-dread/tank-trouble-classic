// SPDX-License-Identifier: GPL-3.0-or-later
// Keyboard and mouse input controller (Firefox / Gecko hardened).

import { NUMPAD_P3_KEYS } from './constants';
import { isValidKeyCode } from './settings';
import type { GameMode, GameSettings, KeyBinding, PlayerInputState } from './types';

export interface CanvasTransform {
  offsetX: number;
  offsetY: number;
  scale: number;
}

const ALWAYS_PREVENT_CODES = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

export class InputManager {
  private heldCodes = new Set<string>();
  private queuedPressCodes = new Set<string>();
  private activeGameplayCodes = new Set<string>();
  private gameplayActive = false;

  private mouseWorldX = 0;
  private mouseWorldY = 0;
  private mouseCanvasX = 0;
  private mouseCanvasY = 0;
  private mouseActive = false;
  private mouseLeftHeld = false;
  private mouseLeftPressed = false;
  private mouseRightHeld = false;

  private canvas: HTMLCanvasElement;
  private transform: CanvasTransform = { offsetX: 0, offsetY: 0, scale: 1 };
  private rebindCallbacks: {
    onCapture: (code: string) => void;
    onCancel: () => void;
    onInvalid: (code: string) => void;
  } | null = null;
  private pauseCallback: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.bindEvents();
  }

  public setPauseCallback(cb: () => void): void {
    this.pauseCallback = cb;
  }

  public setGameplayKeyContext(
    active: boolean,
    mode: GameMode,
    settings: GameSettings
  ): void {
    this.gameplayActive = active;
    this.activeGameplayCodes.clear();
    if (!active) return;

    const addBinding = (b: KeyBinding): void => {
      this.activeGameplayCodes.add(b.up);
      this.activeGameplayCodes.add(b.down);
      this.activeGameplayCodes.add(b.left);
      this.activeGameplayCodes.add(b.right);
      this.activeGameplayCodes.add(b.fire);
    };

    addBinding(settings.p1Keys);
    if (mode === '1p') {
      this.activeGameplayCodes.add('Space');
    }
    if (mode === '2p' || mode === '3p') {
      addBinding(settings.p2Keys);
    }
    if (mode === '3p' && !settings.p3MouseControl) {
      addBinding(NUMPAD_P3_KEYS);
    }
  }

  public startRebindCapture(
    onCapture: (code: string) => void,
    onCancel: () => void,
    onInvalid: (code: string) => void
  ): void {
    this.rebindCallbacks = { onCapture, onCancel, onInvalid };
  }

  public cancelRebindCapture(): void {
    this.rebindCallbacks = null;
  }

  public setCanvasTransform(t: CanvasTransform): void {
    this.transform = t;
    this.updateMouseWorld();
  }

  private updateMouseWorld(): void {
    if (this.transform.scale > 0) {
      this.mouseWorldX = (this.mouseCanvasX - this.transform.offsetX) / this.transform.scale;
      this.mouseWorldY = (this.mouseCanvasY - this.transform.offsetY) / this.transform.scale;
    }
  }

  private bindEvents(): void {
    window.addEventListener('keydown', (e: KeyboardEvent) => {
      if (this.rebindCallbacks) {
        e.preventDefault();
        e.stopPropagation();
        const cbs = this.rebindCallbacks;
        if (e.code === 'Escape') {
          this.rebindCallbacks = null;
          cbs.onCancel();
          return;
        }
        if (!isValidKeyCode(e.code)) {
          cbs.onInvalid(e.code);
          return;
        }
        this.rebindCallbacks = null;
        cbs.onCapture(e.code);
        return;
      }

      if (e.code === 'Escape' && !e.repeat) {
        this.pauseCallback?.();
        return;
      }

      // Prevent browser scrolling & Firefox "search when you start typing" during active play
      if (
        ALWAYS_PREVENT_CODES.has(e.code) ||
        (this.gameplayActive &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          this.activeGameplayCodes.has(e.code))
      ) {
        e.preventDefault();
      }

      if (!e.repeat && !this.heldCodes.has(e.code)) {
        this.queuedPressCodes.add(e.code);
      }
      this.heldCodes.add(e.code);
    });

    window.addEventListener('keyup', (e: KeyboardEvent) => {
      if (this.gameplayActive && e.code === 'Space') {
        e.preventDefault();
      }
      this.heldCodes.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.clearAll();
    });

    const updateMousePos = (e: MouseEvent): void => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseCanvasX = e.clientX - rect.left;
      this.mouseCanvasY = e.clientY - rect.top;
      this.mouseActive = true;
      this.updateMouseWorld();
    };

    this.canvas.addEventListener('mousemove', updateMousePos);
    this.canvas.addEventListener('mouseenter', updateMousePos);

    this.canvas.addEventListener('mousedown', (e: MouseEvent) => {
      updateMousePos(e);
      if (e.button === 0) {
        this.mouseLeftHeld = true;
        this.mouseLeftPressed = true;
      } else if (e.button === 2) {
        this.mouseRightHeld = true;
      }
    });

    window.addEventListener('mouseup', (e: MouseEvent) => {
      if (e.button === 0) {
        this.mouseLeftHeld = false;
      } else if (e.button === 2) {
        this.mouseRightHeld = false;
      }
    });

    this.canvas.addEventListener('contextmenu', (e: MouseEvent) => {
      e.preventDefault();
    });
  }

  public getPlayerInput(
    playerIndex: number,
    mode: GameMode,
    settings: GameSettings
  ): PlayerInputState {
    if (playerIndex === 0) {
      const k = settings.p1Keys;
      const extraFireHeld = mode === '1p' && this.heldCodes.has('Space');
      const extraFirePressed = mode === '1p' && this.queuedPressCodes.has('Space');
      return {
        forward: this.heldCodes.has(k.up),
        backward: this.heldCodes.has(k.down),
        left: this.heldCodes.has(k.left),
        right: this.heldCodes.has(k.right),
        fireHeld: this.heldCodes.has(k.fire) || extraFireHeld,
        firePressed: this.queuedPressCodes.has(k.fire) || extraFirePressed,
        useMouse: false,
        mouseX: 0,
        mouseY: 0,
        mouseActive: false,
        mouseReverse: false,
      };
    }

    if (playerIndex === 1) {
      return this.readKeyBinding(settings.p2Keys);
    }

    if (settings.p3MouseControl) {
      return {
        forward: false,
        backward: false,
        left: false,
        right: false,
        fireHeld: this.mouseLeftHeld,
        firePressed: this.mouseLeftPressed,
        useMouse: true,
        mouseX: this.mouseWorldX,
        mouseY: this.mouseWorldY,
        mouseActive: this.mouseActive,
        mouseReverse: this.mouseRightHeld,
      };
    }

    return this.readKeyBinding(NUMPAD_P3_KEYS);
  }

  private readKeyBinding(k: KeyBinding): PlayerInputState {
    return {
      forward: this.heldCodes.has(k.up),
      backward: this.heldCodes.has(k.down),
      left: this.heldCodes.has(k.left),
      right: this.heldCodes.has(k.right),
      fireHeld: this.heldCodes.has(k.fire),
      firePressed: this.queuedPressCodes.has(k.fire),
      useMouse: false,
      mouseX: 0,
      mouseY: 0,
      mouseActive: false,
      mouseReverse: false,
    };
  }

  /** Must be called once per fixed simulation step after consuming inputs. */
  public flushEdgeTriggers(): void {
    this.queuedPressCodes.clear();
    this.mouseLeftPressed = false;
  }

  public clearAll(): void {
    this.heldCodes.clear();
    this.queuedPressCodes.clear();
    this.mouseLeftHeld = false;
    this.mouseLeftPressed = false;
    this.mouseRightHeld = false;
  }
}

export function formatKeyCode(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'N' + code.slice(6);
  switch (code) {
    case 'ArrowUp':
      return '↑';
    case 'ArrowDown':
      return '↓';
    case 'ArrowLeft':
      return '←';
    case 'ArrowRight':
      return '→';
    case 'Space':
      return 'SPC';
    case 'ShiftLeft':
    case 'ShiftRight':
      return 'SHF';
    case 'ControlLeft':
    case 'ControlRight':
      return 'CTL';
    case 'Enter':
      return 'ENT';
    default:
      return code.slice(0, 4).toUpperCase();
  }
}
