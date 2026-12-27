import type { AudioSettings } from '../audio/SoundEngine.js';
import { ICONS } from './Icons.js';

export interface AudioModalProps {
  settings: AudioSettings;
  onChange: (next: Partial<AudioSettings>) => void;
  onClose: () => void;
}

/**
 * Sleek aquatic-glass Audio Settings popover with Master, SFX, and
 * Underwater Ambience sliders plus quick mute toggle.
 */
export function showAudioSettingsModal(container: HTMLElement, props: AudioModalProps): () => void {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop interactive';
  backdrop.id = 'audio-settings-modal';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'audio-modal-title');

  const pct = (v: number) => `${Math.round(v * 100)}%`;

  backdrop.innerHTML = `
    <div class="card modal-card audio-modal-card">
      <div class="panel-header" style="width:100%;">
        <h2 id="audio-modal-title" style="font-size:21px;display:flex;align-items:center;gap:8px;">
          ${ICONS.sliders} Audio Settings
        </h2>
        <button class="btn btn-ghost btn-sm" id="audio-mute-toggle">
          ${props.settings.muted ? `${ICONS.soundOff} Muted` : `${ICONS.soundOn} On`}
        </button>
      </div>

      <div class="audio-sliders">
        <label class="slider-row">
          <div class="slider-label">
            <span>Master Volume</span>
            <b id="val-master">${pct(props.settings.masterVolume)}</b>
          </div>
          <input type="range" id="range-master" min="0" max="100" value="${Math.round(props.settings.masterVolume * 100)}" />
        </label>

        <label class="slider-row">
          <div class="slider-label">
            <span>Sound Effects (Pumps &amp; Rings)</span>
            <b id="val-sfx">${pct(props.settings.sfxVolume)}</b>
          </div>
          <input type="range" id="range-sfx" min="0" max="100" value="${Math.round(props.settings.sfxVolume * 100)}" />
        </label>

        <label class="slider-row">
          <div class="slider-label">
            <span>Underwater Ambience</span>
            <b id="val-amb">${pct(props.settings.ambienceVolume)}</b>
          </div>
          <input type="range" id="range-amb" min="0" max="100" value="${Math.round(props.settings.ambienceVolume * 100)}" />
        </label>
      </div>

      <div class="modal-actions">
        <button class="btn btn-primary" id="audio-done">Done</button>
      </div>
    </div>
  `;

  container.appendChild(backdrop);

  const muteBtn = backdrop.querySelector<HTMLButtonElement>('#audio-mute-toggle')!;
  let muted = props.settings.muted;
  muteBtn.addEventListener('click', () => {
    muted = !muted;
    muteBtn.innerHTML = muted ? `${ICONS.soundOff} Muted` : `${ICONS.soundOn} On`;
    props.onChange({ muted });
  });

  const bind = (inputId: string, labelId: string, key: 'masterVolume' | 'sfxVolume' | 'ambienceVolume') => {
    const input = backdrop.querySelector<HTMLInputElement>(inputId)!;
    const label = backdrop.querySelector<HTMLElement>(labelId)!;
    input.addEventListener('input', () => {
      const val = Number(input.value) / 100;
      label.textContent = pct(val);
      props.onChange({ [key]: val });
    });
  };

  bind('#range-master', '#val-master', 'masterVolume');
  bind('#range-sfx', '#val-sfx', 'sfxVolume');
  bind('#range-amb', '#val-amb', 'ambienceVolume');

  const doneBtn = backdrop.querySelector<HTMLButtonElement>('#audio-done');
  doneBtn?.addEventListener('click', props.onClose);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) props.onClose();
  });
  queueMicrotask(() => doneBtn?.focus());

  return () => backdrop.remove();
}
