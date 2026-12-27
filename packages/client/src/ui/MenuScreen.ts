import {
  PHYSICS_PRESETS,
  SHELL_THEMES,
  formatTime,
  type DifficultyId,
} from '@waterful/shared/core';
import { effectiveNickname, type PlayerIdentity } from '../identity.js';
import { renderAvatarSvg } from './Avatar.js';
import { ICONS } from './Icons.js';

export interface MenuScreenHandlers {
  onPlaySolo: (difficulty: DifficultyId) => void;
  onOpenOnline: () => void;
  onOnlineIntent?: () => void;
  onNicknameChange: (name: string) => void;
  onShellChange: (themeId: string) => void;
  onToggleMute: () => void;
  onOpenAudioSettings: () => void;
}

export function renderMenuScreen(
  container: HTMLElement,
  identity: PlayerIdentity,
  difficulty: DifficultyId,
  muted: boolean,
  onSelectDifficulty: (d: DifficultyId) => void,
  handlers: MenuScreenHandlers,
  soloLoading = false
): void {
  const bestMs = identity.bestTimes[difficulty];
  const bestText =
    bestMs !== undefined ? `Best ${PHYSICS_PRESETS[difficulty].label}: ${formatTime(bestMs)}` : '';

  container.innerHTML = `
    <div class="menu-screen">
      <div class="card menu-card interactive">
        <div class="menu-brand-row">
          <span class="badge-pill badge-live"><span class="live-dot"></span>Live Online</span>
          <div class="menu-audio-actions">
            <button class="btn btn-ghost btn-sm btn-icon" id="btn-audio-settings" title="Audio settings" aria-label="Audio settings">
              ${ICONS.sliders}
            </button>
            <button class="btn btn-ghost btn-sm" id="btn-mute" aria-label="Toggle sound">
              ${muted ? `${ICONS.soundOff} Muted` : `${ICONS.soundOn} Sound`}
            </button>
          </div>
        </div>

        <div class="menu-hero-copy">
          <div class="menu-logo-lockup">
            ${ICONS.logoMark}
            <h1 class="menu-title">Waterful</h1>
          </div>
          <p class="menu-sub">The nostalgic handheld water ring toss — sculpted in 3D for crisp solo runs and real-time online battles.</p>
        </div>

        <div class="profile-row">
          <div id="menu-avatar">${renderAvatarSvg(identity.avatarSeed, 40)}</div>
          <input
            type="text"
            id="input-nickname"
            maxlength="18"
            placeholder="Your nickname"
            value="${escapeAttr(identity.nickname || '')}"
            aria-label="Player nickname"
          />
        </div>

        <div class="menu-actions">
          <button class="btn btn-primary btn-lg" id="btn-online">
            ${ICONS.globe} Online Battle
          </button>
          <button class="btn btn-secondary btn-lg" id="btn-solo" ${soloLoading ? 'disabled' : ''}>
            ${soloLoading ? `<span class="btn-spinner"></span> Loading...` : `${ICONS.play} Play Solo`}
          </button>
        </div>

        <div class="menu-options-row">
          <div class="difficulty-tabs" role="group" aria-label="Solo difficulty">
            ${(['chill', 'classic', 'pro'] as DifficultyId[])
              .map(
                (d) => `
                <button class="diff-tab ${d === difficulty ? 'active' : ''}" data-diff="${d}">
                  ${PHYSICS_PRESETS[d].label}
                </button>`
              )
              .join('')}
          </div>
          <div class="swatch-group" role="group" aria-label="Toy shell color">
            ${SHELL_THEMES.map(
              (t) => `
              <button
                class="swatch ${t.id === identity.shellTheme ? 'active' : ''}"
                data-shell="${t.id}"
                title="${t.name}"
                aria-label="${t.name}"
                style="background:${t.color}"
              ></button>`
            ).join('')}
          </div>
        </div>

        ${bestText ? `<div class="best-badge" id="menu-best-badge">${ICONS.trophy} ${bestText}</div>` : ''}
        <p class="menu-hint">
          Tap or hold yellow pumps • Keys: <b>A / D</b> or <b>← / →</b><br/>
          Playing as <b id="menu-eff-name">${escapeHtml(effectiveNickname(identity))}</b>
          <span class="menu-guide-sep">•</span>
          <a href="/how-to-play/" class="menu-guide-link">How to Play &amp; FAQ</a>
        </p>
      </div>
    </div>
  `;

  const nickInput = container.querySelector<HTMLInputElement>('#input-nickname')!;
  const effName = container.querySelector<HTMLElement>('#menu-eff-name')!;
  nickInput.addEventListener('input', () => {
    handlers.onNicknameChange(nickInput.value);
    effName.textContent = nickInput.value.trim() || effectiveNickname(identity);
  });

  container.querySelector('#btn-mute')?.addEventListener('click', handlers.onToggleMute);
  container.querySelector('#btn-audio-settings')?.addEventListener('click', handlers.onOpenAudioSettings);
  container.querySelector('#btn-solo')?.addEventListener('click', () => handlers.onPlaySolo(difficulty));
  const onlineBtn = container.querySelector('#btn-online');
  onlineBtn?.addEventListener('click', handlers.onOpenOnline);
  onlineBtn?.addEventListener('pointerenter', () => handlers.onOnlineIntent?.());
  onlineBtn?.addEventListener('focus', () => handlers.onOnlineIntent?.());

  container.querySelectorAll<HTMLButtonElement>('.diff-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      onSelectDifficulty(btn.dataset.diff as DifficultyId);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('.swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = btn.dataset.shell!;
      container.querySelectorAll('.swatch').forEach((el) => el.classList.remove('active'));
      btn.classList.add('active');
      handlers.onShellChange(s);
    });
  });
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

function escapeAttr(s: string): string {
  return escapeHtml(s);
}
