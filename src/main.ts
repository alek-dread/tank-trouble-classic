// SPDX-License-Identifier: GPL-3.0-or-later
// Tank Trouble Classic - Application Entry Point

import { SoundEngine } from './audio';
import { TankTroubleGame } from './game';
import { InputManager } from './input';
import { GameRenderer } from './renderer';
import { UIController } from './ui';

function bootstrap(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  if (!canvas) {
    throw new Error('Missing #game-canvas element');
  }

  const input = new InputManager(canvas);
  const renderer = new GameRenderer(canvas);
  const sound = new SoundEngine();
  const game = new TankTroubleGame(input, renderer, sound);
  new UIController(game, input);

  game.start();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}
