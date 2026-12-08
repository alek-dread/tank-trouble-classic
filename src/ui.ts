// SPDX-License-Identifier: GPL-3.0-or-later
// UI, scorebar, pause menu, and settings modal controller (zero innerHTML with dynamic data).

import {
  ALL_SPECIAL_WEAPONS,
  DEFAULT_P1_KEYS,
  DEFAULT_P2_KEYS,
  PALETTE_BLUE,
  PALETTE_GREEN,
  PALETTE_LAIKA,
  PALETTE_RED,
  WEAPON_LABELS,
} from './constants';
import type { HudSnapshot, TankTroubleGame } from './game';
import { formatKeyCode, type InputManager } from './input';
import { drawWeaponIcon, renderTankPreviewCanvas } from './renderer';
import type { KeyBinding, SpecialWeaponType } from './types';

export class UIController {
  private game: TankTroubleGame;
  private input: InputManager;

  private menuOverlay: HTMLElement;
  private hudBar: HTMLElement;
  private scoreContainer: HTMLElement;
  private topToolbar: HTMLElement;
  private pauseOverlay: HTMLElement;
  private settingsModal: HTMLElement;
  private muteBtn: HTMLButtonElement;
  private iconSoundOn: HTMLElement;
  private iconSoundOff: HTMLElement;
  private weaponGrid: HTMLElement;
  private rebindStatus: HTMLElement;

  private activeRebindBtn: HTMLButtonElement | null = null;
  private previousFocus: HTMLElement | null = null;
  private lastCardSignature = '';

  constructor(game: TankTroubleGame, input: InputManager) {
    this.game = game;
    this.input = input;

    this.menuOverlay = this.req('#menu-overlay');
    this.hudBar = this.req('#hud-bar');
    this.scoreContainer = this.req('#score-cards');
    this.topToolbar = this.req('#top-toolbar');
    this.pauseOverlay = this.req('#pause-overlay');
    this.settingsModal = this.req('#settings-modal');
    this.muteBtn = this.req('#btn-mute') as HTMLButtonElement;
    this.iconSoundOn = this.req('#icon-sound-on');
    this.iconSoundOff = this.req('#icon-sound-off');
    this.weaponGrid = this.req('#weapon-toggles');
    this.rebindStatus = this.req('#rebind-status');

    this.initMenuPreviews();
    this.bindMenuButtons();
    this.bindToolbarButtons();
    this.bindSettingsModal();

    this.input.setPauseCallback(() => {
      if (!this.settingsModal.hidden) {
        this.closeSettings();
        return;
      }
      if (this.game.getScreen() === 'playing') {
        this.game.togglePause();
        if (this.game.isPaused()) {
          this.req('#btn-resume').focus();
        }
      }
    });

    this.game.setHudListener((snap) => this.updateHud(snap));
  }

  private req(selector: string): HTMLElement {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`Missing required UI element: ${selector}`);
    return el;
  }

  private initMenuPreviews(): void {
    const draw = (
      selector: string,
      palette: typeof PALETTE_RED,
      isLaika: boolean,
      angle: number
    ): void => {
      const c = document.querySelector<HTMLCanvasElement>(selector);
      if (c) renderTankPreviewCanvas(c, palette, isLaika, angle);
    };

    draw('#prev-1p-a', PALETTE_RED, false, 0);
    draw('#prev-1p-b', PALETTE_LAIKA, true, Math.PI);
    draw('#prev-2p-a', PALETTE_RED, false, 0);
    draw('#prev-2p-b', PALETTE_GREEN, false, Math.PI);
    draw('#prev-3p-a', PALETTE_RED, false, -0.2);
    draw('#prev-3p-b', PALETTE_GREEN, false, -1.57);
    draw('#prev-3p-c', PALETTE_BLUE, false, Math.PI + 0.2);
  }

  private bindMenuButtons(): void {
    const startAndBlur = (selector: string, mode: '1p' | '2p' | '3p'): void => {
      const btn = this.req(selector);
      btn.addEventListener('click', () => {
        btn.blur();
        this.game.startMatch(mode);
      });
    };

    startAndBlur('#btn-mode-1p', '1p');
    startAndBlur('#btn-mode-2p', '2p');
    startAndBlur('#btn-mode-3p', '3p');
    this.req('#btn-menu-settings').addEventListener('click', () => this.openSettings());

    // Unlock Web Audio on first user gesture (Firefox autoplay policy)
    const unlockOnce = (): void => {
      this.game.sound.unlock();
    };
    window.addEventListener('pointerdown', unlockOnce, { once: true });
    window.addEventListener('keydown', unlockOnce, { once: true });
  }

  private bindToolbarButtons(): void {
    this.muteBtn.addEventListener('click', () => {
      this.muteBtn.blur();
      this.game.sound.unlock();
      if (this.game.settings.muted) {
        this.game.settings.muted = false;
        // Restore audible volume if user had dragged slider down to 0
        if (this.game.settings.volume <= 0) {
          this.game.settings.volume = 0.75;
        }
      } else {
        this.game.settings.muted = true;
      }
      this.game.saveSettings();
      if (!this.game.settings.muted) this.game.sound.playUiClick();
    });

    const settingsBtn = this.req('#btn-settings');
    settingsBtn.addEventListener('click', () => {
      settingsBtn.blur();
      this.openSettings();
    });

    const pauseBtn = this.req('#btn-pause');
    pauseBtn.addEventListener('click', () => {
      pauseBtn.blur();
      this.game.sound.playUiClick();
      this.game.togglePause();
      if (this.game.isPaused()) {
        this.req('#btn-resume').focus();
      }
    });

    const homeBtn = this.req('#btn-home');
    homeBtn.addEventListener('click', () => {
      homeBtn.blur();
      this.game.returnToMenu();
    });

    // Pause overlay buttons
    const resumeBtn = this.req('#btn-resume');
    resumeBtn.addEventListener('click', () => {
      resumeBtn.blur();
      this.game.sound.playUiClick();
      this.game.togglePause(false);
    });
    this.req('#btn-pause-settings').addEventListener('click', () => this.openSettings());
    this.req('#btn-reset-scores').addEventListener('click', () => {
      this.game.sound.playUiClick();
      this.game.resetScores();
      this.game.togglePause(false);
    });
    this.req('#btn-pause-menu').addEventListener('click', () => this.game.returnToMenu());
  }

  private bindSettingsModal(): void {
    this.req('#btn-settings-close').addEventListener('click', () => this.closeSettings());
    this.settingsModal.addEventListener('click', (e) => {
      if (e.target === this.settingsModal) this.closeSettings();
    });

    this.weaponGrid.replaceChildren();
    for (const weapon of ALL_SPECIAL_WEAPONS) {
      const info = WEAPON_LABELS[weapon];
      const label = document.createElement('label');
      label.className = 'weapon-toggle-card';
      label.title = info.desc;

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.dataset['weapon'] = weapon;
      cb.checked = this.game.settings.enabledWeapons[weapon];
      cb.addEventListener('change', () => {
        this.game.settings.enabledWeapons[weapon] = cb.checked;
        this.game.saveSettings();
        this.game.sound.playUiClick();
      });

      const iconCanvas = document.createElement('canvas');
      iconCanvas.width = 28;
      iconCanvas.height = 28;
      iconCanvas.className = 'weapon-toggle-icon';
      const ictx = iconCanvas.getContext('2d');
      if (ictx) {
        ictx.translate(14, 14);
        drawWeaponIcon(ictx, weapon, 22);
      }

      const nameSpan = document.createElement('span');
      nameSpan.className = 'weapon-toggle-name';
      nameSpan.textContent = info.name;

      label.append(cb, iconCanvas, nameSpan);
      this.weaponGrid.appendChild(label);
    }

    const laikaCb = this.req('#opt-laika-laser') as HTMLInputElement;
    laikaCb.addEventListener('change', () => {
      this.game.settings.laikaLaserOnly = laikaCb.checked;
      this.game.saveSettings();
    });

    const p3MouseCb = this.req('#opt-p3-mouse') as HTMLInputElement;
    p3MouseCb.addEventListener('change', () => {
      this.game.settings.p3MouseControl = p3MouseCb.checked;
      this.game.saveSettings();
    });

    const volSlider = this.req('#opt-volume') as HTMLInputElement;
    volSlider.addEventListener('input', () => {
      this.game.settings.volume = Number(volSlider.value) / 100;
      this.game.settings.muted = this.game.settings.volume <= 0;
      this.game.saveSettings();
    });

    const rebindButtons = this.settingsModal.querySelectorAll<HTMLButtonElement>('[data-rebind]');
    rebindButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const spec = btn.dataset['rebind'];
        if (!spec) return;
        const [player, action] = spec.split(':') as ['p1' | 'p2', keyof KeyBinding];
        this.startKeyRebind(btn, player, action);
      });
    });

    this.req('#btn-reset-keys').addEventListener('click', () => {
      this.cancelActiveRebind();
      this.game.settings.p1Keys = { ...DEFAULT_P1_KEYS };
      this.game.settings.p2Keys = { ...DEFAULT_P2_KEYS };
      this.game.saveSettings();
      this.syncSettingsInputs();
      this.game.sound.playUiClick();
    });
  }

  private cancelActiveRebind(): void {
    this.input.cancelRebindCapture();
    if (this.activeRebindBtn) {
      this.activeRebindBtn.classList.remove('listening');
      this.activeRebindBtn = null;
    }
    this.rebindStatus.textContent = '';
    this.syncSettingsInputs();
  }

  private isKeyUsedElsewhere(
    code: string,
    targetPlayer: 'p1' | 'p2',
    targetAction: keyof KeyBinding
  ): boolean {
    const pairs: Array<['p1' | 'p2', KeyBinding]> = [
      ['p1', this.game.settings.p1Keys],
      ['p2', this.game.settings.p2Keys],
    ];
    for (const [player, map] of pairs) {
      for (const action of Object.keys(map) as Array<keyof KeyBinding>) {
        if (player === targetPlayer && action === targetAction) continue;
        if (map[action] === code) return true;
      }
    }
    return false;
  }

  private startKeyRebind(
    btn: HTMLButtonElement,
    player: 'p1' | 'p2',
    action: keyof KeyBinding
  ): void {
    if (this.activeRebindBtn) {
      this.activeRebindBtn.classList.remove('listening');
      this.syncSettingsInputs();
    }
    this.activeRebindBtn = btn;
    btn.classList.add('listening');
    btn.textContent = '...';
    this.rebindStatus.textContent = 'Press any key to assign (Esc to cancel)';

    this.input.startRebindCapture(
      (code) => {
        if (this.isKeyUsedElsewhere(code, player, action)) {
          btn.classList.remove('listening');
          this.activeRebindBtn = null;
          this.syncSettingsInputs();
          this.rebindStatus.textContent = `${formatKeyCode(code)} is already bound to another control.`;
          return;
        }
        if (player === 'p1') {
          this.game.settings.p1Keys[action] = code;
        } else {
          this.game.settings.p2Keys[action] = code;
        }
        this.game.saveSettings();
        btn.classList.remove('listening');
        this.activeRebindBtn = null;
        this.rebindStatus.textContent = '';
        this.syncSettingsInputs();
        this.game.sound.playUiClick();
      },
      () => {
        this.cancelActiveRebind();
      },
      (badCode) => {
        this.rebindStatus.textContent = `${formatKeyCode(badCode)} is reserved and cannot be bound.`;
      }
    );
  }

  private openSettings(): void {
    this.game.sound.unlock();
    this.game.sound.playUiClick();
    this.previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (this.game.getScreen() === 'playing' && !this.game.isPaused()) {
      this.game.togglePause(true);
    }
    this.syncSettingsInputs();
    this.settingsModal.hidden = false;
    this.pauseOverlay.hidden = true;
    this.req('#btn-settings-close').focus();
  }

  private closeSettings(): void {
    this.cancelActiveRebind();
    this.settingsModal.hidden = true;
    if (this.game.getScreen() === 'playing' && this.game.isPaused()) {
      this.pauseOverlay.hidden = false;
      this.req('#btn-resume').focus();
    } else if (this.previousFocus && document.contains(this.previousFocus)) {
      this.previousFocus.focus();
    }
    this.previousFocus = null;
    this.game.sound.playUiClick();
  }

  private syncSettingsInputs(): void {
    const s = this.game.settings;
    for (const weapon of ALL_SPECIAL_WEAPONS) {
      const cb = this.weaponGrid.querySelector<HTMLInputElement>(
        `input[data-weapon="${weapon}"]`
      );
      if (cb) cb.checked = s.enabledWeapons[weapon];
    }

    (this.req('#opt-laika-laser') as HTMLInputElement).checked = s.laikaLaserOnly;
    (this.req('#opt-p3-mouse') as HTMLInputElement).checked = s.p3MouseControl;
    (this.req('#opt-volume') as HTMLInputElement).value = String(Math.round(s.volume * 100));

    const rebindButtons = this.settingsModal.querySelectorAll<HTMLButtonElement>('[data-rebind]');
    rebindButtons.forEach((btn) => {
      const spec = btn.dataset['rebind'];
      if (!spec) return;
      const [player, action] = spec.split(':') as ['p1' | 'p2', keyof KeyBinding];
      const map = player === 'p1' ? s.p1Keys : s.p2Keys;
      btn.textContent = formatKeyCode(map[action]);
    });
  }

  private updateHud(snap: HudSnapshot): void {
    const isMenu = snap.screen === 'menu';
    this.menuOverlay.hidden = !isMenu;
    this.hudBar.hidden = isMenu;
    this.topToolbar.hidden = isMenu;
    this.pauseOverlay.hidden = isMenu || !snap.paused || !this.settingsModal.hidden;

    const isMuted = this.game.settings.muted;
    this.iconSoundOn.hidden = isMuted;
    this.iconSoundOff.hidden = !isMuted;
    this.muteBtn.setAttribute('aria-label', isMuted ? 'Unmute Sound' : 'Mute Sound');

    if (isMenu) return;

    const sig =
      snap.tanks.map((t) => `${t.id}:${t.name}:${t.isLaika}`).join('|') +
      `|${snap.mode}|${JSON.stringify(this.game.settings.p1Keys)}|${JSON.stringify(this.game.settings.p2Keys)}|${this.game.settings.p3MouseControl}`;

    if (sig !== this.lastCardSignature) {
      this.lastCardSignature = sig;
      this.rebuildScoreCards(snap);
    }

    snap.tanks.forEach((t, idx) => {
      const card = this.scoreContainer.children[idx] as HTMLElement | undefined;
      if (!card) return;
      card.classList.toggle('eliminated', !t.alive);

      const scoreEl = card.querySelector<HTMLElement>('.score-value');
      if (scoreEl) {
        scoreEl.textContent = String(t.score);
        scoreEl.classList.toggle('flash', t.scoreFlashing);
      }

      const weaponBadge = card.querySelector<HTMLElement>('.weapon-badge');
      if (weaponBadge) {
        if (t.weapon === 'standard') {
          weaponBadge.hidden = true;
        } else {
          weaponBadge.hidden = false;
          const label = WEAPON_LABELS[t.weapon as SpecialWeaponType].name;
          weaponBadge.textContent =
            t.weapon === 'booby_trap' ? `${label} (${t.weaponAmmo})` : label;
        }
      }
    });
  }

  private createKeycap(text: string, extraClass?: string): HTMLSpanElement {
    const span = document.createElement('span');
    span.className = extraClass ? `keycap ${extraClass}` : 'keycap';
    span.textContent = text;
    return span;
  }

  private rebuildScoreCards(snap: HudSnapshot): void {
    this.scoreContainer.replaceChildren();
    const s = this.game.settings;

    snap.tanks.forEach((t, idx) => {
      const card = document.createElement('div');
      card.className = 'score-card';

      const iconCanvas = document.createElement('canvas');
      iconCanvas.className = 'score-tank-canvas';
      iconCanvas.width = 58;
      iconCanvas.height = 44;

      const info = document.createElement('div');
      info.className = 'score-info';

      const topRow = document.createElement('div');
      topRow.className = 'score-top-row';

      const nameEl = document.createElement('span');
      nameEl.className = 'score-name';
      nameEl.textContent = t.name;
      nameEl.style.color = t.palette.dark;

      const weaponBadge = document.createElement('span');
      weaponBadge.className = 'weapon-badge';
      weaponBadge.hidden = true;

      topRow.append(nameEl, weaponBadge);

      const ctrlEl = document.createElement('div');
      ctrlEl.className = 'score-controls';
      if (t.isAI) {
        ctrlEl.append(this.createKeycap('AI BOT', 'ai-badge'));
      } else if (idx === 0) {
        const k = s.p1Keys;
        const moveText = `${formatKeyCode(k.up)}${formatKeyCode(k.left)}${formatKeyCode(k.down)}${formatKeyCode(k.right)}`;
        const fireText = snap.mode === '1p' ? `${formatKeyCode(k.fire)} / SPC` : formatKeyCode(k.fire);
        ctrlEl.append(this.createKeycap(moveText), this.createKeycap(fireText, 'fire-cap'));
      } else if (idx === 1) {
        const k = s.p2Keys;
        const moveText = `${formatKeyCode(k.up)}${formatKeyCode(k.left)}${formatKeyCode(k.down)}${formatKeyCode(k.right)}`;
        ctrlEl.append(
          this.createKeycap(moveText),
          this.createKeycap(formatKeyCode(k.fire), 'fire-cap')
        );
      } else if (s.p3MouseControl) {
        ctrlEl.append(this.createKeycap('MOUSE'), this.createKeycap('CLICK', 'fire-cap'));
      } else {
        ctrlEl.append(this.createKeycap('NUM 8456'), this.createKeycap('NUM 0', 'fire-cap'));
      }

      info.append(topRow, ctrlEl);

      const scoreEl = document.createElement('div');
      scoreEl.className = 'score-value';
      scoreEl.textContent = String(t.score);
      scoreEl.style.color = t.palette.body;

      card.append(iconCanvas, info, scoreEl);
      this.scoreContainer.appendChild(card);

      renderTankPreviewCanvas(iconCanvas, t.palette, t.isLaika, -0.25);
    });
  }
}
