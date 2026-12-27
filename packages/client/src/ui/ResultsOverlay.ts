import { formatTime } from '@waterful/shared/core';
import { ICONS } from './Icons.js';

export interface ResultsModalProps {
  mode: 'solo' | 'online';
  title: string;
  subtitle: string;
  localName: string;
  localPlaced: number;
  localTimeMs: number;
  opponentName?: string;
  opponentPlaced?: number;
  opponentTimeMs?: number;
  targetRings: number;
  isWinner: boolean;
  isDraw?: boolean;
  matchDurationMs: number;
  rematchStatusText?: string;
  rematchDisabled?: boolean;
  shareHint?: string;
  onPrimary: () => void;
  primaryLabel: string;
  onShare?: () => void;
  onExit: () => void;
  exitLabel: string;
}

/**
 * Non-blocking celebratory Results card docked cleanly along the lower viewport
 * so the winning 3D Waterful toy and its live bubble/confetti celebration remain
 * proudly visible instead of hidden behind a dark full-screen backdrop.
 */
export function showResultsModal(container: HTMLElement, props: ResultsModalProps): () => void {
  const backdrop = document.createElement('div');
  backdrop.className = 'results-backdrop';
  backdrop.id = 'results-modal';

  backdrop.innerHTML = `
    <div class="card results-card interactive">
      <div class="results-header">
        ${props.isWinner ? `<span style="color:#ffd23f;">${ICONS.trophy}</span>` : ''}
        <h2 id="results-title">${escapeHtml(props.title)}</h2>
      </div>
      <p style="font-size:13.5px;color:var(--ink-muted);">${escapeHtml(props.subtitle)}</p>

      ${
        props.mode === 'online' && props.opponentName
          ? `
          <div class="result-score-grid">
            <div class="result-player-box ${props.isWinner && !props.isDraw ? 'winner' : ''}">
              <div style="font-size:11.5px;font-weight:800;color:var(--ink-muted);">${escapeHtml(props.localName)} (You)</div>
              <div class="result-big">${props.localPlaced}/${props.targetRings}</div>
              <div style="font-size:11.5px;color:var(--ink-muted);">${props.localTimeMs > 0 ? formatTime(props.localTimeMs) : '—'}</div>
            </div>
            <div class="result-player-box ${!props.isWinner && !props.isDraw ? 'winner' : ''}">
              <div style="font-size:11.5px;font-weight:800;color:var(--ink-muted);">${escapeHtml(props.opponentName)}</div>
              <div class="result-big">${props.opponentPlaced ?? 0}/${props.targetRings}</div>
              <div style="font-size:11.5px;color:var(--ink-muted);">${props.opponentTimeMs && props.opponentTimeMs > 0 ? formatTime(props.opponentTimeMs) : '—'}</div>
            </div>
          </div>
          <div style="font-size:12px;color:var(--ink-muted);">Match duration: <b>${formatTime(props.matchDurationMs)}</b></div>
        `
          : `
          <div class="result-player-box winner">
            <div style="font-size:11.5px;font-weight:800;color:var(--ink-muted);">Completion Time</div>
            <div class="result-big">${formatTime(props.localTimeMs)}</div>
          </div>
        `
      }

      ${props.rematchStatusText ? `<div style="font-size:12.5px;font-weight:800;color:var(--aqua);">${escapeHtml(props.rematchStatusText)}</div>` : ''}
      ${props.shareHint ? `<div style="font-size:12px;font-weight:800;color:var(--mint);display:flex;align-items:center;justify-content:center;gap:5px;">${ICONS.check} ${escapeHtml(props.shareHint)}</div>` : ''}

      <div class="modal-actions">
        <button class="btn btn-primary" id="res-primary" ${props.rematchDisabled ? 'disabled' : ''}>
          ${escapeHtml(props.primaryLabel)}
        </button>
        ${props.onShare ? `<button class="btn btn-secondary" id="res-share">${ICONS.share} Share</button>` : ''}
        <button class="btn btn-ghost" id="res-exit">${escapeHtml(props.exitLabel)}</button>
      </div>
    </div>
  `;

  container.appendChild(backdrop);

  backdrop.querySelector('#res-primary')?.addEventListener('click', props.onPrimary);
  backdrop.querySelector('#res-share')?.addEventListener('click', () => props.onShare?.());
  backdrop.querySelector('#res-exit')?.addEventListener('click', props.onExit);

  return () => backdrop.remove();
}

export function showPauseModal(
  container: HTMLElement,
  onResume: () => void,
  onRestart: () => void,
  onMenu: () => void
): () => void {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop interactive';
  backdrop.id = 'pause-modal';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'pause-title');
  backdrop.innerHTML = `
    <div class="card modal-card">
      <h2 id="pause-title">Paused</h2>
      <p style="font-size:14px;color:var(--ink-muted);">Take a breath — the rings will wait.</p>
      <div class="modal-actions">
        <button class="btn btn-primary" id="pause-resume">${ICONS.play} Resume</button>
        <button class="btn btn-secondary" id="pause-restart">Restart</button>
        <button class="btn btn-ghost" id="pause-menu">Menu</button>
      </div>
    </div>
  `;
  container.appendChild(backdrop);
  const resumeBtn = backdrop.querySelector<HTMLButtonElement>('#pause-resume');
  resumeBtn?.addEventListener('click', onResume);
  backdrop.querySelector('#pause-restart')?.addEventListener('click', onRestart);
  backdrop.querySelector('#pause-menu')?.addEventListener('click', onMenu);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) onResume();
  });
  queueMicrotask(() => resumeBtn?.focus());
  return () => backdrop.remove();
}

export function showForfeitConfirmModal(
  container: HTMLElement,
  onConfirm: () => void,
  onCancel: () => void
): () => void {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop interactive';
  backdrop.id = 'forfeit-confirm-modal';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'forfeit-title');
  backdrop.innerHTML = `
    <div class="card modal-card">
      <h2 id="forfeit-title" style="font-size:22px;">Forfeit match?</h2>
      <p style="font-size:13.5px;color:var(--ink-muted);">Your opponent will be declared the winner.</p>
      <div class="modal-actions">
        <button class="btn btn-danger" id="confirm-forfeit">${ICONS.flag} Forfeit</button>
        <button class="btn btn-secondary" id="cancel-forfeit">Keep Playing</button>
      </div>
    </div>
  `;
  container.appendChild(backdrop);
  backdrop.querySelector('#confirm-forfeit')?.addEventListener('click', onConfirm);
  const cancelBtn = backdrop.querySelector<HTMLButtonElement>('#cancel-forfeit');
  cancelBtn?.addEventListener('click', onCancel);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) onCancel();
  });
  queueMicrotask(() => cancelBtn?.focus());
  return () => backdrop.remove();
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
