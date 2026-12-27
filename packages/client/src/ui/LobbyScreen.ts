import { SHELL_THEMES } from '@waterful/shared/core';
import { effectiveNickname, type PlayerIdentity } from '../identity.js';
import type { OnlineViewSnapshot } from '../game/OnlineController.js';
import type { ServerHealthSnapshot, ServerHealthState } from '../network/NetworkClient.js';
import { renderAvatarSvg } from './Avatar.js';
import { ICONS } from './Icons.js';

export interface OnlineHubProps {
  identity: PlayerIdentity;
  serverStatus: ServerHealthState;
  healthSnap?: ServerHealthSnapshot;
  searching: boolean;
  error: string;
  prefillCode: string;
  busy: boolean;
  busyAction?: 'create' | 'join' | 'quick' | null;
  onNicknameChange: (name: string) => void;
  onCodeChange?: (code: string) => void;
  onCreatePrivate: () => void;
  onJoinCode: (code: string) => void;
  onQuickMatch: () => void;
  onCancelSearch: () => void;
  onPlaySolo?: () => void;
  onBack: () => void;
}

export function formatLiveActivityMarkup(snap?: ServerHealthSnapshot): { className: string; html: string } {
  if (!snap || snap.state !== 'online') {
    return { className: 'live-activity-bar is-hidden', html: '' };
  }
  const { activeRooms, maxRooms, playersOnline, waitingPublicRooms } = snap;
  if (waitingPublicRooms > 0) {
    const noun = waitingPublicRooms === 1 ? 'opponent' : 'opponents';
    return {
      className: 'live-activity-bar is-match',
      html: `<span class="status-dot pulse"></span><span>${waitingPublicRooms} ${noun} waiting — instant Quick Match!</span>`,
    };
  }
  if (activeRooms >= maxRooms) {
    return {
      className: 'live-activity-bar is-full',
      html: `<span class="status-dot warn"></span><span>Server full (${activeRooms}/${maxRooms} rooms) — join an open code or play Solo</span>`,
    };
  }
  if (playersOnline > 0) {
    return {
      className: 'live-activity-bar',
      html: `<span class="activity-dot"></span><span>${playersOnline} online • ${activeRooms}/${maxRooms} rooms</span>`,
    };
  }
  return {
    className: 'live-activity-bar',
    html: `<span class="activity-dot"></span><span>Server ready • ${activeRooms}/${maxRooms} rooms</span>`,
  };
}

export function renderOnlineHub(container: HTMLElement, props: OnlineHubProps): void {
  const statusLabel =
    props.serverStatus === 'checking'
      ? 'Checking server...'
      : props.serverStatus === 'waking'
      ? 'Waking server...'
      : props.serverStatus === 'online'
      ? 'Server online'
      : 'Server unreachable';
  const dotClass =
    props.serverStatus === 'online'
      ? 'status-dot'
      : props.serverStatus === 'offline'
      ? 'status-dot offline'
      : 'status-dot warn pulse';
  const activity = formatLiveActivityMarkup(
    props.serverStatus === 'online' ? props.healthSnap : undefined
  );
  const suggestSolo = Boolean(props.onPlaySolo) && /full|capacity|reach|expired|solo/i.test(props.error);

  container.innerHTML = `
    <div class="center-screen">
      <div class="card panel-card interactive">
        <div class="panel-header">
          <h2>Online Battle</h2>
          <span class="badge-pill" id="hub-server-status"><span class="${dotClass}"></span>${statusLabel}</span>
        </div>

        <div class="${activity.className}" id="hub-live-activity">${activity.html}</div>

        <div class="profile-row">
          ${renderAvatarSvg(props.identity.avatarSeed, 40)}
          <input
            type="text"
            id="hub-nickname"
            maxlength="18"
            placeholder="Enter nickname"
            value="${escapeHtml(props.identity.nickname || '')}"
            aria-label="Nickname"
          />
        </div>

        ${
          props.error
            ? `<div class="error-banner" role="alert">
                <span>${escapeHtml(props.error)}</span>
                ${suggestSolo ? `<button type="button" class="error-banner-inline-btn" id="btn-hub-solo">Play Solo</button>` : ''}
              </div>`
            : ''
        }

        ${
          props.searching
            ? `
            <div class="searching-box">
              <div style="display:flex;align-items:center;gap:12px;">
                <div class="spinner"></div>
                <div>
                  <div style="font-weight:800;">Finding an opponent...</div>
                  <div style="font-size:12px;color:var(--ink-muted);">Real players only — no bots</div>
                </div>
              </div>
              <button class="btn btn-danger btn-sm" id="btn-cancel-search">Cancel</button>
            </div>
          `
            : `
            <button class="btn btn-primary btn-lg" id="btn-quick-match" ${props.busy ? 'disabled' : ''}>
              ${props.busyAction === 'quick' ? `<span class="btn-spinner"></span> Matching...` : `${ICONS.bolt} Quick Match`}
            </button>
            <button class="btn btn-secondary btn-lg" id="btn-create-private" ${props.busy ? 'disabled' : ''}>
              ${props.busyAction === 'create' ? `<span class="btn-spinner"></span> Creating...` : `${ICONS.lock} Create Private Match`}
            </button>
          `
        }

        <div class="divider">or join with code</div>

        <form id="join-form" class="join-row">
          <input
            type="text"
            id="input-room-code"
            maxlength="6"
            placeholder="ABC123"
            value="${escapeHtml(props.prefillCode)}"
            autocomplete="off"
            aria-label="Room code"
          />
          <button type="submit" class="btn btn-success" id="btn-join-code" ${props.busy ? 'disabled' : ''}>
            ${props.busyAction === 'join' ? 'Joining...' : 'Join'}
          </button>
        </form>

        <div style="display:flex;justify-content:space-between;align-items:center;">
          <button class="btn btn-ghost btn-sm" id="btn-hub-back">${ICONS.back} Back</button>
          <span style="font-size:12px;color:var(--ink-muted);">Playing as <b>${escapeHtml(effectiveNickname(props.identity))}</b></span>
        </div>
      </div>
    </div>
  `;

  const nickInput = container.querySelector<HTMLInputElement>('#hub-nickname');
  nickInput?.addEventListener('input', () => props.onNicknameChange(nickInput.value));

  const codeInput = container.querySelector<HTMLInputElement>('#input-room-code');
  codeInput?.addEventListener('input', () => {
    codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    props.onCodeChange?.(codeInput.value);
  });

  container.querySelector('#btn-quick-match')?.addEventListener('click', props.onQuickMatch);
  container.querySelector('#btn-create-private')?.addEventListener('click', props.onCreatePrivate);
  container.querySelector('#btn-cancel-search')?.addEventListener('click', props.onCancelSearch);
  container.querySelector('#btn-hub-solo')?.addEventListener('click', () => props.onPlaySolo?.());
  container.querySelector('#btn-hub-back')?.addEventListener('click', props.onBack);

  container.querySelector('#join-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    props.onJoinCode(codeInput?.value || '');
  });
}

export interface LobbyProps {
  snap: OnlineViewSnapshot;
  mySessionId: string;
  showWaitingNudge?: boolean;
  onPlaySolo?: () => void;
  onToggleReady: () => void;
  onCopyCode: () => void;
  onCopyLink: () => void;
  onShareLink?: () => void;
  onLeave: () => void;
  copiedHint: string;
}

function shellInfo(themeId?: string): { name: string; color: string } {
  const found = SHELL_THEMES.find((t) => t.id === themeId) ?? SHELL_THEMES[0];
  return { name: found.name, color: found.color };
}

export function renderMatchLobby(container: HTMLElement, props: LobbyProps): void {
  const { snap } = props;
  const me = snap.local;
  const opp = snap.opponent;
  const inviteUrl = `${window.location.origin}/play/${snap.roomCode}`;
  const isWaiting = snap.phase === 'waiting' || !opp;
  const canReady = !isWaiting && Boolean(opp?.connected);
  const myShell = shellInfo(me?.shellTheme);
  const oppShell = opp ? shellInfo(opp.shellTheme === me?.shellTheme ? (me?.shellTheme === 'cobalt' ? 'coral' : 'cobalt') : opp.shellTheme) : null;
  const canWebShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  container.innerHTML = `
    <div class="center-screen">
      <div class="card panel-card interactive">
        <div class="panel-header">
          <h2>${isWaiting ? 'Waiting for Opponent' : 'Match Lobby'}</h2>
          <span class="badge-pill">${snap.roomCode ? `Code ${escapeHtml(snap.roomCode)}` : 'Lobby'}</span>
        </div>

        <div class="invite-box">
          <div class="code-row">
            <div>
              <div style="font-size:11px;font-weight:800;color:var(--ink-muted);text-transform:uppercase;letter-spacing:.08em;">Room Code</div>
              <div class="room-code-pill" id="lobby-room-code">${escapeHtml(snap.roomCode)}</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button class="btn btn-ghost btn-sm" id="btn-copy-code">${ICONS.copy} Code</button>
              <button class="btn btn-secondary btn-sm" id="btn-copy-link">${ICONS.copy} Copy Link</button>
              ${canWebShare ? `<button class="btn btn-primary btn-sm" id="btn-share-link">${ICONS.share} Invite</button>` : ''}
            </div>
          </div>
          <div style="font-size:12px;color:var(--ink-muted);word-break:break-all;">
            ${escapeHtml(inviteUrl)}
          </div>
          ${props.copiedHint ? `<div style="font-size:12px;font-weight:800;color:var(--mint);display:flex;align-items:center;gap:5px;">${ICONS.check} ${escapeHtml(props.copiedHint)}</div>` : ''}
        </div>

        <div class="lobby-players">
          <div class="player-slot ${me?.ready ? 'ready' : ''}">
            ${renderAvatarSvg(me?.avatarSeed ?? 11, 52)}
            <div class="slot-name">${escapeHtml(me?.nickname ?? 'You')}</div>
            <div class="slot-shell"><span class="slot-shell-dot" style="background:${myShell.color};"></span>${escapeHtml(myShell.name)}</div>
            <div class="slot-tag">You • Online</div>
            <span class="ready-pill ${me?.ready ? 'is-ready' : ''}">
              ${me?.ready ? `${ICONS.check} Ready` : 'Not Ready'}
            </span>
          </div>

          ${
            opp
              ? `
              <div class="player-slot joined ${opp.ready ? 'ready' : ''}">
                ${renderAvatarSvg(opp.avatarSeed, 52)}
                <div class="slot-name">${escapeHtml(opp.nickname)}</div>
                <div class="slot-shell"><span class="slot-shell-dot" style="background:${oppShell?.color ?? '#1b7ec2'};"></span>${escapeHtml(oppShell?.name ?? 'Ocean Blue')}</div>
                <div class="slot-tag">Opponent • ${opp.connected ? 'Online' : 'Reconnecting'}</div>
                <span class="ready-pill ${opp.ready ? 'is-ready' : ''}">
                  ${opp.ready ? `${ICONS.check} Ready` : 'Not Ready'}
                </span>
              </div>
            `
              : `
              <div class="player-slot empty">
                <div class="spinner" style="margin:14px 0;"></div>
                <div class="slot-name">Open Seat</div>
                <div class="slot-tag">Share link to invite</div>
                <span class="ready-pill">Waiting...</span>
              </div>
            `
          }
        </div>

        <p class="rules-bar">
          First to settle all <b>${snap.targetRings} rings</b> onto the pegs wins! Both players have identical physics and must tap Ready to start.
        </p>

        ${
          isWaiting && props.showWaitingNudge
            ? `
            <div class="waiting-nudge" id="lobby-waiting-nudge" role="status">
              <div class="waiting-nudge-text">
                ${
                  !snap.isPrivate
                    ? 'No public opponents online yet. Share this invite link with a friend, or practice in Solo!'
                    : 'Still waiting for your friend? Share the link above, or warm up in Solo mode.'
                }
              </div>
              ${
                props.onPlaySolo
                  ? `<button class="btn btn-secondary btn-sm" id="btn-nudge-solo">Play Solo</button>`
                  : ''
              }
            </div>
          `
            : ''
        }

        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
          <button
            class="btn ${me?.ready ? 'btn-ghost' : 'btn-success'} btn-lg"
            id="btn-ready"
            ${canReady ? '' : 'disabled'}
          >
            ${me?.ready ? 'Cancel Ready' : `${ICONS.check} Ready Up`}
          </button>
          <button class="btn btn-ghost" id="btn-leave-lobby">Leave</button>
        </div>
      </div>
    </div>
  `;

  container.querySelector('#btn-copy-code')?.addEventListener('click', props.onCopyCode);
  container.querySelector('#btn-copy-link')?.addEventListener('click', props.onCopyLink);
  container.querySelector('#btn-share-link')?.addEventListener('click', () => props.onShareLink?.());
  container.querySelector('#btn-ready')?.addEventListener('click', props.onToggleReady);
  container.querySelector('#btn-nudge-solo')?.addEventListener('click', () => props.onPlaySolo?.());
  container.querySelector('#btn-leave-lobby')?.addEventListener('click', props.onLeave);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
