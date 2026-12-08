// SPDX-License-Identifier: GPL-3.0-or-later
// UI, scorebar, modals, color picker, weapons guide, and victory screen (zero dynamic innerHTML).

import {
  ALL_SPECIAL_WEAPONS,
  DEFAULT_P1_KEYS,
  DEFAULT_P2_KEYS,
  MAX_STANDARD_BULLETS,
  PALETTE_LAIKA,
  TANK_COLOR_IDS,
  TANK_PALETTES,
  WEAPON_LABELS,
} from './constants';
import type { HudSnapshot, TankTroubleGame } from './game';
import { formatKeyCode, type InputManager } from './input';
import { drawWeaponIcon, renderTankPreviewCanvas } from './renderer';
import type {
  AiDifficulty,
  KeyBinding,
  MatchLimit,
  SpecialWeaponType,
  TankColorId,
} from './types';

export class UIController {
  private game: TankTroubleGame;
  private input: InputManager;

  private menuOverlay: HTMLElement;
  private hudBar: HTMLElement;
  private scoreContainer: HTMLElement;
  private matchGoalTag: HTMLElement;
  private topToolbar: HTMLElement;
  private pauseOverlay: HTMLElement;
  private settingsModal: HTMLElement;
  private guideModal: HTMLElement;
  private victoryOverlay: HTMLElement;
  private muteBtn: HTMLButtonElement;
  private fullscreenBtn: HTMLButtonElement;
  private iconSoundOn: HTMLElement;
  private iconSoundOff: HTMLElement;
  private weaponGrid: HTMLElement;
  private guideList: HTMLElement;
  private colorRowsContainer: HTMLElement;
  private rebindStatus: HTMLElement;
  private victoryTitle: HTMLElement;
  private victoryCanvas: HTMLCanvasElement;
  private victoryStatsBody: HTMLElement;

  private activeRebindBtn: HTMLButtonElement | null = null;
  private previousFocus: HTMLElement | null = null;
  private lastCardSignature = '';
  private lastVictorySignature = '';

  constructor(game: TankTroubleGame, input: InputManager) {
    this.game = game;
    this.input = input;

    this.menuOverlay = this.req('#menu-overlay');
    this.hudBar = this.req('#hud-bar');
    this.scoreContainer = this.req('#score-cards');
    this.matchGoalTag = this.req('#match-goal-tag');
    this.topToolbar = this.req('#top-toolbar');
    this.pauseOverlay = this.req('#pause-overlay');
    this.settingsModal = this.req('#settings-modal');
    this.guideModal = this.req('#guide-modal');
    this.victoryOverlay = this.req('#victory-overlay');
    this.muteBtn = this.req('#btn-mute') as HTMLButtonElement;
    this.fullscreenBtn = this.req('#btn-fullscreen') as HTMLButtonElement;
    this.iconSoundOn = this.req('#icon-sound-on');
    this.iconSoundOff = this.req('#icon-sound-off');
    this.weaponGrid = this.req('#weapon-toggles');
    this.guideList = this.req('#guide-weapon-list');
    this.colorRowsContainer = this.req('#tank-color-pickers');
    this.rebindStatus = this.req('#rebind-status');
    this.victoryTitle = this.req('#victory-title');
    this.victoryCanvas = this.req('#victory-tank-canvas') as HTMLCanvasElement;
    this.victoryStatsBody = this.req('#victory-stats-body');

    this.refreshMenuPreviews();
    this.bindMenuButtons();
    this.bindToolbarButtons();
    this.bindSettingsModal();
    this.bindGuideModal();
    this.bindVictoryOverlay();

    this.input.setPauseCallback(() => {
      if (!this.settingsModal.hidden) {
        this.closeSettings();
        return;
      }
      if (!this.guideModal.hidden) {
        this.closeGuide();
        return;
      }
      if (this.game.getScreen() === 'playing' && this.game.getRoundPhase() !== 'match_over') {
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

  private refreshMenuPreviews(): void {
    const s = this.game.settings;
    const p1 = TANK_PALETTES[s.p1Color];
    const p2 = TANK_PALETTES[s.p2Color];
    const p3 = TANK_PALETTES[s.p3Color];

    const draw = (selector: string, palette: typeof p1, isLaika: boolean, angle: number): void => {
      const c = document.querySelector<HTMLCanvasElement>(selector);
      if (c) renderTankPreviewCanvas(c, palette, isLaika, angle);
    };

    draw('#prev-1p-a', p1, false, 0);
    draw('#prev-1p-b', PALETTE_LAIKA, true, Math.PI);
    draw('#prev-2p-a', p1, false, 0);
    draw('#prev-2p-b', p2, false, Math.PI);
    draw('#prev-3p-a', p1, false, -0.2);
    draw('#prev-3p-b', p2, false, -1.57);
    draw('#prev-3p-c', p3, false, Math.PI + 0.2);

    const setDot = (sel: string, color: string): void => {
      const el = document.querySelector<HTMLElement>(sel);
      if (el) el.style.backgroundColor = color;
    };
    setDot('#menu-dot-p1', p1.body);
    setDot('#menu-dot-p2', p2.body);
    setDot('#menu-dot-p3', p3.body);
    setDot('#rebind-dot-p1', p1.body);
    setDot('#rebind-dot-p2', p2.body);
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
    this.req('#btn-menu-guide').addEventListener('click', () => this.openGuide());

    // Keep Web Audio unlocked on any user gesture in Firefox
    const unlock = (): void => {
      this.game.sound.unlock();
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
  }

  private bindToolbarButtons(): void {
    // Fullscreen toggle (cleanly hidden if unsupported by embedding context)
    if (!document.fullscreenEnabled) {
      this.fullscreenBtn.hidden = true;
    } else {
      this.fullscreenBtn.addEventListener('click', () => {
        this.fullscreenBtn.blur();
        this.game.sound.playUiClick();
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        } else {
          void document.documentElement.requestFullscreen().catch(() => {});
        }
      });
    }

    this.muteBtn.addEventListener('click', () => {
      this.muteBtn.blur();
      this.game.sound.unlock();
      if (this.game.settings.muted) {
        this.game.settings.muted = false;
        if (this.game.settings.volume <= 0) {
          this.game.settings.volume = 0.75;
        }
      } else {
        this.game.settings.muted = true;
      }
      this.game.saveSettings();
      if (!this.game.settings.muted) this.game.sound.playUiClick();
    });

    const guideBtn = this.req('#btn-guide');
    guideBtn.addEventListener('click', () => {
      guideBtn.blur();
      this.openGuide();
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

    // Weapon toggles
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

    // Weapon quick presets
    this.req('#btn-weapons-all').addEventListener('click', () => {
      for (const w of ALL_SPECIAL_WEAPONS) this.game.settings.enabledWeapons[w] = true;
      this.game.saveSettings();
      this.syncSettingsInputs();
      this.game.sound.playUiClick();
    });
    this.req('#btn-weapons-none').addEventListener('click', () => {
      for (const w of ALL_SPECIAL_WEAPONS) this.game.settings.enabledWeapons[w] = false;
      this.game.saveSettings();
      this.syncSettingsInputs();
      this.game.sound.playUiClick();
    });

    // AI Difficulty & Match Target selectors
    const diffSelect = this.req('#opt-ai-difficulty') as HTMLSelectElement;
    diffSelect.addEventListener('change', () => {
      this.game.settings.aiDifficulty = diffSelect.value as AiDifficulty;
      this.game.saveSettings();
      this.game.sound.playUiClick();
    });

    const matchSelect = this.req('#opt-match-limit') as HTMLSelectElement;
    matchSelect.addEventListener('change', () => {
      this.game.settings.matchLimit = Number(matchSelect.value) as MatchLimit;
      this.game.saveSettings();
      this.game.sound.playUiClick();
    });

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

    const shakeCb = this.req('#opt-screen-shake') as HTMLInputElement;
    shakeCb.addEventListener('change', () => {
      this.game.settings.screenShake = shakeCb.checked;
      this.game.saveSettings();
    });

    const volSlider = this.req('#opt-volume') as HTMLInputElement;
    volSlider.addEventListener('input', () => {
      this.game.settings.volume = Number(volSlider.value) / 100;
      this.game.settings.muted = this.game.settings.volume <= 0;
      this.game.saveSettings();
    });

    // Tank color swatch pickers for P1, P2, P3
    this.buildColorPickers();

    // Key rebinding buttons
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

  private buildColorPickers(): void {
    this.colorRowsContainer.replaceChildren();
    const players: Array<{ key: 'p1Color' | 'p2Color' | 'p3Color'; label: string }> = [
      { key: 'p1Color', label: 'Player 1' },
      { key: 'p2Color', label: 'Player 2' },
      { key: 'p3Color', label: 'Player 3' },
    ];

    for (const p of players) {
      const row = document.createElement('div');
      row.className = 'color-picker-row';

      const lbl = document.createElement('span');
      lbl.className = 'color-picker-label';
      lbl.textContent = p.label;

      const swatches = document.createElement('div');
      swatches.className = 'swatch-group';

      for (const colorId of TANK_COLOR_IDS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'color-swatch';
        btn.dataset['playerColor'] = p.key;
        btn.dataset['colorId'] = colorId;
        btn.title = colorId[0]!.toUpperCase() + colorId.slice(1);
        btn.setAttribute('aria-label', `${p.label} ${colorId}`);
        btn.style.backgroundColor = TANK_PALETTES[colorId].body;

        btn.addEventListener('click', () => {
          this.selectPlayerColor(p.key, colorId);
        });
        swatches.appendChild(btn);
      }

      row.append(lbl, swatches);
      this.colorRowsContainer.appendChild(row);
    }
  }

  private selectPlayerColor(
    targetKey: 'p1Color' | 'p2Color' | 'p3Color',
    colorId: TankColorId
  ): void {
    const s = this.game.settings;
    const prevColor = s[targetKey];
    if (prevColor === colorId) return;

    // Smoothly swap if another player already holds this color
    const allKeys: Array<'p1Color' | 'p2Color' | 'p3Color'> = ['p1Color', 'p2Color', 'p3Color'];
    for (const other of allKeys) {
      if (other !== targetKey && s[other] === colorId) {
        s[other] = prevColor;
      }
    }
    s[targetKey] = colorId;
    this.game.saveSettings();
    this.refreshMenuPreviews();
    this.syncSettingsInputs();
    this.game.sound.playUiClick();
  }

  private bindGuideModal(): void {
    this.req('#btn-guide-close').addEventListener('click', () => this.closeGuide());
    this.guideModal.addEventListener('click', (e) => {
      if (e.target === this.guideModal) this.closeGuide();
    });

    this.guideList.replaceChildren();
    for (const weapon of ALL_SPECIAL_WEAPONS) {
      const info = WEAPON_LABELS[weapon];
      const item = document.createElement('div');
      item.className = 'guide-weapon-item';

      const iconCanvas = document.createElement('canvas');
      iconCanvas.width = 30;
      iconCanvas.height = 30;
      iconCanvas.className = 'weapon-toggle-icon';
      const ictx = iconCanvas.getContext('2d');
      if (ictx) {
        ictx.translate(15, 15);
        drawWeaponIcon(ictx, weapon, 24);
      }

      const textWrap = document.createElement('div');
      textWrap.className = 'guide-weapon-text';
      const strong = document.createElement('strong');
      strong.textContent = info.name;
      const desc = document.createElement('span');
      desc.textContent = info.desc;
      textWrap.append(strong, desc);

      item.append(iconCanvas, textWrap);
      this.guideList.appendChild(item);
    }
  }

  private bindVictoryOverlay(): void {
    this.req('#btn-victory-again').addEventListener('click', () => {
      this.victoryOverlay.hidden = true;
      this.lastVictorySignature = '';
      this.game.playAgain();
    });
    this.req('#btn-victory-menu').addEventListener('click', () => {
      this.victoryOverlay.hidden = true;
      this.lastVictorySignature = '';
      this.game.returnToMenu();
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
    this.guideModal.hidden = true;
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

  private openGuide(): void {
    this.game.sound.unlock();
    this.game.sound.playUiClick();
    this.previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (this.game.getScreen() === 'playing' && !this.game.isPaused()) {
      this.game.togglePause(true);
    }
    this.settingsModal.hidden = true;
    this.pauseOverlay.hidden = true;
    this.guideModal.hidden = false;
    this.req('#btn-guide-close').focus();
  }

  private closeGuide(): void {
    this.guideModal.hidden = true;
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

    (this.req('#opt-ai-difficulty') as HTMLSelectElement).value = s.aiDifficulty;
    (this.req('#opt-match-limit') as HTMLSelectElement).value = String(s.matchLimit);
    (this.req('#opt-laika-laser') as HTMLInputElement).checked = s.laikaLaserOnly;
    (this.req('#opt-p3-mouse') as HTMLInputElement).checked = s.p3MouseControl;
    (this.req('#opt-screen-shake') as HTMLInputElement).checked = s.screenShake;
    (this.req('#opt-volume') as HTMLInputElement).value = String(Math.round(s.volume * 100));

    // Sync active color swatch selection
    const swatches = this.colorRowsContainer.querySelectorAll<HTMLButtonElement>('.color-swatch');
    swatches.forEach((btn) => {
      const pKey = btn.dataset['playerColor'] as 'p1Color' | 'p2Color' | 'p3Color' | undefined;
      const cid = btn.dataset['colorId'] as TankColorId | undefined;
      if (!pKey || !cid) return;
      const active = s[pKey] === cid;
      btn.classList.toggle('selected', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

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
    const isMatchOver = !isMenu && snap.roundPhase === 'match_over';
    const modalOpen = !this.settingsModal.hidden || !this.guideModal.hidden;

    this.menuOverlay.hidden = !isMenu;
    this.hudBar.hidden = isMenu;
    this.topToolbar.hidden = isMenu;
    this.pauseOverlay.hidden = isMenu || isMatchOver || !snap.paused || modalOpen;
    this.victoryOverlay.hidden = !isMatchOver;

    const isMuted = this.game.settings.muted;
    this.iconSoundOn.hidden = isMuted;
    this.iconSoundOff.hidden = !isMuted;
    this.muteBtn.setAttribute('aria-label', isMuted ? 'Unmute Sound' : 'Mute Sound');

    if (isMenu) {
      this.refreshMenuPreviews();
      return;
    }

    if (snap.matchLimit > 0) {
      this.matchGoalTag.hidden = false;
      this.matchGoalTag.textContent = `FIRST TO ${snap.matchLimit}`;
    } else {
      this.matchGoalTag.hidden = true;
    }

    if (isMatchOver) {
      this.renderVictoryOverlay(snap);
    }

    const sig =
      snap.tanks.map((t) => `${t.id}:${t.name}:${t.isLaika}:${t.palette.body}`).join('|') +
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
      const ammoBar = card.querySelector<HTMLElement>('.ammo-pips');

      if (weaponBadge && ammoBar) {
        if (t.weapon === 'standard') {
          weaponBadge.hidden = true;
          ammoBar.hidden = false;
          for (let p = 0; p < MAX_STANDARD_BULLETS; p++) {
            const pip = ammoBar.children[p] as HTMLElement | undefined;
            if (pip) {
              pip.classList.toggle('filled', p < t.standardAmmoRemaining);
            }
          }
        } else {
          weaponBadge.hidden = false;
          ammoBar.hidden = true;
          const label = WEAPON_LABELS[t.weapon as SpecialWeaponType].name;
          weaponBadge.textContent =
            t.weapon === 'booby_trap' ? `${label} (${t.weaponAmmo})` : label;
        }
      }
    });
  }

  private renderVictoryOverlay(snap: HudSnapshot): void {
    const sig = `${snap.roundNumber}:${snap.matchWinnerId}:${snap.tanks.map((t) => t.score).join(',')}`;
    if (sig === this.lastVictorySignature) return;
    this.lastVictorySignature = sig;

    const winner = snap.tanks.find((t) => t.id === snap.matchWinnerId) ?? snap.tanks[0];
    if (winner) {
      this.victoryTitle.textContent = `${winner.name} WINS!`;
      this.victoryTitle.style.color = winner.palette.body;
      renderTankPreviewCanvas(this.victoryCanvas, winner.palette, winner.isLaika, -0.2);
    }

    this.victoryStatsBody.replaceChildren();
    const sorted = [...snap.tanks].sort((a, b) => b.score - a.score);
    for (const t of sorted) {
      const tr = document.createElement('tr');
      const cells = [
        t.name,
        String(t.score),
        String(t.stats.kills),
        String(t.stats.selfKills),
        String(t.stats.cratesPickedUp),
        String(t.stats.shotsFired),
      ];
      cells.forEach((val, idx) => {
        const td = document.createElement('td');
        td.textContent = val;
        if (idx === 0) {
          td.className = 'stat-player';
          td.style.color = t.palette.dark;
        }
        tr.appendChild(td);
      });
      this.victoryStatsBody.appendChild(tr);
    }

    this.req('#btn-victory-again').focus();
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

      const ammoBar = document.createElement('span');
      ammoBar.className = 'ammo-pips';
      ammoBar.setAttribute('aria-label', 'Standard cannon ammo');
      for (let p = 0; p < MAX_STANDARD_BULLETS; p++) {
        const pip = document.createElement('span');
        pip.className = 'ammo-pip filled';
        ammoBar.appendChild(pip);
      }

      topRow.append(nameEl, weaponBadge, ammoBar);

      const ctrlEl = document.createElement('div');
      ctrlEl.className = 'score-controls';
      if (t.isAI) {
        const diffLabel =
          s.aiDifficulty === 'normal'
            ? 'AI NORMAL'
            : s.aiDifficulty === 'ace'
              ? 'AI ACE'
              : 'AI LAIKA';
        ctrlEl.append(this.createKeycap(diffLabel, 'ai-badge'));
      } else if (idx === 0) {
        const k = s.p1Keys;
        const moveText = `${formatKeyCode(k.up)}${formatKeyCode(k.left)}${formatKeyCode(k.down)}${formatKeyCode(k.right)}`;
        const fireText =
          snap.mode === '1p' ? `${formatKeyCode(k.fire)} / SPC` : formatKeyCode(k.fire);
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
