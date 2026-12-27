import { RING_COLORS, formatTime, type PumpSide } from '@waterful/shared/core';
import { renderAvatarSvg } from './Avatar.js';
import { ICONS } from './Icons.js';

export interface HudPlayerInfo {
  nickname: string;
  avatarSeed: number;
  placedCount: number;
  connected: boolean;
  shellColor?: string;
}

export interface GameHudProps {
  mode: 'solo' | 'online';
  local: HudPlayerInfo;
  opponent: HudPlayerInfo | null;
  targetRings: number;
  elapsedMs: number;
  rttMs: number;
  muted: boolean;
  noticeText: string;
  noticeDanger: boolean;
  countdownVal: number;
  onPump: (side: PumpSide, pressed: boolean) => void;
  onToggleMute: () => void;
  onOpenAudioSettings: () => void;
  onPauseOrForfeit: () => void;
  onHome: () => void;
}

function renderPips(placed: number, total: number): string {
  return Array.from({ length: total })
    .map((_, i) => {
      const col = RING_COLORS[i % RING_COLORS.length];
      const active = i < placed;
      const style = active ? `--pip-col:${col};` : '';
      return `<span class="pip ${active ? 'filled' : ''}" style="${style}"></span>`;
    })
    .join('');
}

const SHELL_SWATCH: Record<string, string> = {
  coral: '#f26a63',
  cobalt: '#47a6ef',
  teal: '#3dc9c0',
  amber: '#f4a93a',
};

function swatchColor(shell?: string, fallback = '#f26a63'): string {
  if (!shell) return fallback;
  return SHELL_SWATCH[shell] || shell;
}

const LEFT_ARROW_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>`;
const RIGHT_ARROW_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>`;

export class GameHudView {
  private container: HTMLElement;
  private mounted = false;
  private onPump: (side: PumpSide, pressed: boolean) => void = () => {};
  private onToggleMute: () => void = () => {};
  private onOpenAudioSettings: () => void = () => {};
  private onPauseOrForfeit: () => void = () => {};
  private onHome: () => void = () => {};
  private leftBtn: HTMLButtonElement | null = null;
  private rightBtn: HTMLButtonElement | null = null;
  private lastLocalPlaced = -1;
  private lastOppPlaced = -1;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  mount(props: GameHudProps): void {
    this.onPump = props.onPump;
    this.onToggleMute = props.onToggleMute;
    this.onOpenAudioSettings = props.onOpenAudioSettings;
    this.onPauseOrForfeit = props.onPauseOrForfeit;
    this.onHome = props.onHome;

    const isLandscape = window.innerWidth / Math.max(1, window.innerHeight) >= 1.15;
    const localCol = swatchColor(props.local.shellColor, '#f26a63');
    const oppCol = swatchColor(props.opponent?.shellColor, '#47a6ef');

    this.container.innerHTML = `
      <div class="game-hud ${props.mode === 'online' && isLandscape ? 'online-landscape' : ''}" id="game-hud-root">
        <div class="hud-header-wrap">
          <div class="hud-top">
            <div class="hud-player" id="hud-local" style="--player-col:${localCol};">
              <div class="hud-av-ring">${renderAvatarSvg(props.local.avatarSeed, 28)}<span class="conn-dot ${props.local.connected ? 'ok' : 'off'}"></span></div>
              <div class="hud-player-info">
                <div class="hud-player-name" id="hud-local-name">${escapeHtml(props.local.nickname)}</div>
                <div class="ring-pips" id="hud-local-pips">${renderPips(props.local.placedCount, props.targetRings)}</div>
              </div>
              <div class="hud-score-num" id="hud-local-score">${props.local.placedCount}<span>/${props.targetRings}</span></div>
            </div>

            <div class="hud-center">
              <span class="hud-timer" id="hud-timer">${formatTime(props.elapsedMs)}</span>
              ${props.mode === 'online' ? `<span class="ping-badge" id="hud-ping">${props.rttMs ? props.rttMs + 'ms' : 'LIVE'}</span>` : ''}
            </div>

            <div class="hud-actions">
              ${
                props.opponent
                  ? `
                  <div class="hud-player hud-opp" id="hud-opp" style="--player-col:${oppCol};">
                    <div class="hud-score-num" id="hud-opp-score">${props.opponent.placedCount}<span>/${props.targetRings}</span></div>
                    <div class="hud-player-info align-end">
                      <div class="hud-player-name" id="hud-opp-name">${escapeHtml(props.opponent.nickname)}</div>
                      <div class="ring-pips" id="hud-opp-pips">${renderPips(props.opponent.placedCount, props.targetRings)}</div>
                    </div>
                    <div class="hud-av-ring">${renderAvatarSvg(props.opponent.avatarSeed, 28)}<span class="conn-dot ${props.opponent.connected ? 'ok' : 'off'}" id="hud-opp-conn"></span></div>
                  </div>
                `
                  : ''
              }
              <div class="hud-tool-cluster">
                <button class="hud-icon-btn" id="hud-audio-settings" title="Audio settings" aria-label="Audio settings">${ICONS.sliders}</button>
                <button class="hud-icon-btn" id="hud-mute" aria-label="Toggle sound">${props.muted ? ICONS.soundOff : ICONS.soundOn}</button>
                <button class="hud-sec-btn" id="hud-action" title="${props.mode === 'solo' ? 'Pause' : 'Forfeit match'}">
                  ${props.mode === 'solo' ? `${ICONS.pause}<span>Pause</span>` : `${ICONS.flag}<span>Forfeit</span>`}
                </button>
                ${props.mode === 'solo' ? `<button class="hud-sec-btn" id="hud-home"><span>Menu</span></button>` : ''}
              </div>
            </div>
          </div>

          <div class="notice-strip ${props.noticeDanger ? 'danger' : ''} ${props.noticeText ? '' : 'hide'}" id="hud-notice">
            ${escapeHtml(props.noticeText)}
          </div>
        </div>

        ${props.mode === 'online' ? `<div class="pip-label" id="pip-label">Opponent</div>` : ''}

        <div class="pump-dock-wrap">
          <div class="pump-bar">
            <button class="pump-btn pump-btn-left interactive" id="pump-left" aria-label="Left water pump">
              <span class="pump-well">
                <span class="pump-cap">
                  <span class="pump-arrow">${LEFT_ARROW_SVG}</span>
                  <span class="pump-label">LEFT</span>
                  <span class="key-cap">A / ←</span>
                </span>
              </span>
            </button>
            <button class="pump-btn pump-btn-right interactive" id="pump-right" aria-label="Right water pump">
              <span class="pump-well">
                <span class="pump-cap">
                  <span class="pump-arrow">${RIGHT_ARROW_SVG}</span>
                  <span class="pump-label">RIGHT</span>
                  <span class="key-cap">D / →</span>
                </span>
              </span>
            </button>
          </div>
        </div>
      </div>

      <div class="countdown-overlay ${props.countdownVal > 0 ? '' : 'hide'}" id="hud-countdown">
        <div class="countdown-num" id="hud-countdown-num">${props.countdownVal > 0 ? props.countdownVal : ''}</div>
      </div>
    `;

    this.leftBtn = this.container.querySelector('#pump-left');
    this.rightBtn = this.container.querySelector('#pump-right');
    this.lastLocalPlaced = props.local.placedCount;
    this.lastOppPlaced = props.opponent?.placedCount ?? -1;

    this.bindPumpButton(this.leftBtn, 0);
    this.bindPumpButton(this.rightBtn, 1);

    this.container.querySelector('#hud-audio-settings')?.addEventListener('click', () => this.onOpenAudioSettings());
    this.container.querySelector('#hud-mute')?.addEventListener('click', () => this.onToggleMute());
    this.container.querySelector('#hud-action')?.addEventListener('click', () => this.onPauseOrForfeit());
    this.container.querySelector('#hud-home')?.addEventListener('click', () => this.onHome());
    this.mounted = true;
  }

  private bindPumpButton(btn: HTMLButtonElement | null, side: PumpSide): void {
    if (!btn) return;
    const set = (on: boolean) => {
      btn.classList.toggle('active', on);
      this.onPump(side, on);
    };
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      btn.setPointerCapture(e.pointerId);
      set(true);
    });
    btn.addEventListener('pointerup', () => set(false));
    btn.addEventListener('pointercancel', () => set(false));
    btn.addEventListener('lostpointercapture', () => set(false));
  }

  setPumpActive(side: PumpSide, active: boolean): void {
    const btn = side === 0 ? this.leftBtn : this.rightBtn;
    btn?.classList.toggle('active', active);
  }

  update(props: Partial<GameHudProps> & { targetRings: number }): void {
    if (!this.mounted) return;
    const root = this.container.querySelector('#game-hud-root');
    if (root && props.mode === 'online') {
      const isLandscape = window.innerWidth / Math.max(1, window.innerHeight) >= 1.15;
      root.classList.toggle('online-landscape', isLandscape);
    }

    if (props.local) {
      const nameEl = this.container.querySelector('#hud-local-name');
      const pipsEl = this.container.querySelector('#hud-local-pips');
      const scoreEl = this.container.querySelector('#hud-local-score');
      if (nameEl) nameEl.textContent = props.local.nickname;
      if (pipsEl) pipsEl.innerHTML = renderPips(props.local.placedCount, props.targetRings);
      if (scoreEl) {
        scoreEl.innerHTML = `${props.local.placedCount}<span>/${props.targetRings}</span>`;
        if (props.local.placedCount > this.lastLocalPlaced && this.lastLocalPlaced >= 0) {
          scoreEl.classList.remove('score-pop');
          void (scoreEl as HTMLElement).offsetWidth;
          scoreEl.classList.add('score-pop');
        }
        this.lastLocalPlaced = props.local.placedCount;
      }
    }

    if (props.opponent) {
      const nameEl = this.container.querySelector('#hud-opp-name');
      const pipsEl = this.container.querySelector('#hud-opp-pips');
      const scoreEl = this.container.querySelector('#hud-opp-score');
      const connEl = this.container.querySelector('#hud-opp-conn');
      if (nameEl) nameEl.textContent = props.opponent.nickname;
      if (pipsEl) pipsEl.innerHTML = renderPips(props.opponent.placedCount, props.targetRings);
      if (scoreEl) {
        scoreEl.innerHTML = `${props.opponent.placedCount}<span>/${props.targetRings}</span>`;
        if (props.opponent.placedCount > this.lastOppPlaced && this.lastOppPlaced >= 0) {
          scoreEl.classList.remove('score-pop');
          void (scoreEl as HTMLElement).offsetWidth;
          scoreEl.classList.add('score-pop');
        }
        this.lastOppPlaced = props.opponent.placedCount;
      }
      if (connEl) {
        connEl.classList.toggle('ok', props.opponent.connected);
        connEl.classList.toggle('off', !props.opponent.connected);
      }
    }

    if (props.elapsedMs !== undefined) {
      const tEl = this.container.querySelector('#hud-timer');
      if (tEl) tEl.textContent = formatTime(props.elapsedMs);
    }

    if (props.rttMs !== undefined) {
      const pEl = this.container.querySelector('#hud-ping');
      if (pEl) {
        pEl.textContent = props.rttMs > 0 ? `${props.rttMs}ms` : 'LIVE';
        pEl.classList.toggle('warn', props.rttMs > 250 && props.rttMs <= 500);
        pEl.classList.toggle('bad', props.rttMs > 500);
      }
    }

    if (props.muted !== undefined) {
      const mEl = this.container.querySelector('#hud-mute');
      if (mEl) mEl.innerHTML = props.muted ? ICONS.soundOff : ICONS.soundOn;
    }

    if (props.noticeText !== undefined) {
      const nEl = this.container.querySelector('#hud-notice');
      if (nEl) {
        nEl.textContent = props.noticeText;
        nEl.classList.toggle('hide', !props.noticeText);
        nEl.classList.toggle('danger', Boolean(props.noticeDanger));
      }
    }

    if (props.countdownVal !== undefined) {
      const cd = this.container.querySelector('#hud-countdown');
      const num = this.container.querySelector('#hud-countdown-num');
      if (cd && num) {
        const show = props.countdownVal > 0;
        cd.classList.toggle('hide', !show);
        if (show && num.textContent !== String(props.countdownVal)) {
          num.textContent = String(props.countdownVal);
          num.classList.remove('countdown-num');
          void (num as HTMLElement).offsetWidth;
          num.classList.add('countdown-num');
        }
      }
    }
  }

  unmount(): void {
    this.mounted = false;
    this.leftBtn = null;
    this.rightBtn = null;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
