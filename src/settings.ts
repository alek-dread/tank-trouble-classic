// SPDX-License-Identifier: GPL-3.0-or-later
// Settings persistence with strict validation of anything read from storage.

import {
  ALL_SPECIAL_WEAPONS,
  TANK_COLOR_IDS,
  createDefaultSettings,
} from './constants';
import type {
  AiDifficulty,
  GameSettings,
  KeyBinding,
  MatchLimit,
  TankColorId,
} from './types';

const STORAGE_KEY = 'tank_trouble_classic_settings_v1';

/** KeyboardEvent.code values are short alphanumeric identifiers ("KeyQ", "Numpad0"). */
const KEY_CODE_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,23}$/;

/** Codes that can never be bound because the game or browser reserves them. */
export const RESERVED_CODES: ReadonlySet<string> = new Set(['Escape', 'Tab', 'F5', 'F11', 'F12']);

const VALID_DIFFICULTIES = new Set<AiDifficulty>(['normal', 'classic', 'ace']);
const VALID_MATCH_LIMITS = new Set<MatchLimit>([0, 5, 10, 20]);
const VALID_COLORS = new Set<TankColorId>(TANK_COLOR_IDS);

export function isValidKeyCode(code: unknown): code is string {
  return typeof code === 'string' && KEY_CODE_PATTERN.test(code) && !RESERVED_CODES.has(code);
}

function sanitizeKeys(raw: unknown, fallback: KeyBinding): KeyBinding {
  const out: KeyBinding = { ...fallback };
  if (!raw || typeof raw !== 'object') return out;
  const obj = raw as Record<string, unknown>;
  for (const action of Object.keys(fallback) as Array<keyof KeyBinding>) {
    const v = obj[action];
    if (isValidKeyCode(v)) out[action] = v;
  }
  return out;
}

function sanitizeColor(raw: unknown, fallback: TankColorId): TankColorId {
  return typeof raw === 'string' && VALID_COLORS.has(raw as TankColorId)
    ? (raw as TankColorId)
    : fallback;
}

/** Builds a fully valid settings object from untrusted parsed JSON. */
export function sanitizeSettings(raw: unknown): GameSettings {
  const d = createDefaultSettings();
  if (!raw || typeof raw !== 'object') return d;
  const obj = raw as Record<string, unknown>;

  const bool = (v: unknown, fb: boolean): boolean => (typeof v === 'boolean' ? v : fb);

  const volume =
    typeof obj['volume'] === 'number' && Number.isFinite(obj['volume'])
      ? Math.min(1, Math.max(0, obj['volume']))
      : d.volume;

  const aiDifficulty: AiDifficulty =
    typeof obj['aiDifficulty'] === 'string' &&
    VALID_DIFFICULTIES.has(obj['aiDifficulty'] as AiDifficulty)
      ? (obj['aiDifficulty'] as AiDifficulty)
      : d.aiDifficulty;

  const matchLimit: MatchLimit =
    typeof obj['matchLimit'] === 'number' &&
    VALID_MATCH_LIMITS.has(obj['matchLimit'] as MatchLimit)
      ? (obj['matchLimit'] as MatchLimit)
      : d.matchLimit;

  const p1Color = sanitizeColor(obj['p1Color'], d.p1Color);
  let p2Color = sanitizeColor(obj['p2Color'], d.p2Color);
  let p3Color = sanitizeColor(obj['p3Color'], d.p3Color);

  // Guarantee distinct colors across P1, P2, and P3 even if storage was hand-edited
  if (p2Color === p1Color) {
    p2Color = TANK_COLOR_IDS.find((c) => c !== p1Color && c !== p3Color) ?? d.p2Color;
  }
  if (p3Color === p1Color || p3Color === p2Color) {
    p3Color = TANK_COLOR_IDS.find((c) => c !== p1Color && c !== p2Color) ?? d.p3Color;
  }

  const enabled = { ...d.enabledWeapons };
  const rawEnabled = obj['enabledWeapons'];
  if (rawEnabled && typeof rawEnabled === 'object') {
    for (const w of ALL_SPECIAL_WEAPONS) {
      enabled[w] = bool((rawEnabled as Record<string, unknown>)[w], enabled[w]);
    }
  }

  return {
    muted: bool(obj['muted'], d.muted),
    volume,
    laikaLaserOnly: bool(obj['laikaLaserOnly'], d.laikaLaserOnly),
    p3MouseControl: bool(obj['p3MouseControl'], d.p3MouseControl),
    aiDifficulty,
    matchLimit,
    screenShake: bool(obj['screenShake'], d.screenShake),
    p1Color,
    p2Color,
    p3Color,
    enabledWeapons: enabled,
    p1Keys: sanitizeKeys(obj['p1Keys'], d.p1Keys),
    p2Keys: sanitizeKeys(obj['p2Keys'], d.p2Keys),
  };
}

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return sanitizeSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return createDefaultSettings();
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage may be disabled (private mode, file:// policies); settings stay in memory.
  }
}
