import './styles.css';
import {
  CLOSE_CODE_ROOM_EXPIRED,
  INITIAL_RING_POSES,
  PHYSICS_PRESETS,
  RING_COUNT,
  formatTime,
  sanitizeNickname,
  sanitizeRoomCode,
  type DifficultyId,
  type PumpSide,
} from '@waterful/shared/core';
import { trackEvent } from './analytics.js';
import { SoundEngine } from './audio/SoundEngine.js';
import { OnlineController, type OnlineViewSnapshot } from './game/OnlineController.js';
import { SoloController } from './game/SoloController.js';
import {
  effectiveNickname,
  loadIdentity,
  recordBestTime,
  saveIdentity,
  type PlayerIdentity,
} from './identity.js';
import {
  NetworkClient,
  type ConnectionStatus,
  type ServerHealthSnapshot,
  type ServerHealthState,
} from './network/NetworkClient.js';
import { StageRenderer, type StagePerfStats } from './render/StageRenderer.js';
import { showAudioSettingsModal } from './ui/AudioSettingsModal.js';
import { GameHudView } from './ui/GameHud.js';
import { formatLiveActivityMarkup, renderMatchLobby, renderOnlineHub } from './ui/LobbyScreen.js';
import { renderMenuScreen } from './ui/MenuScreen.js';
import { showForfeitConfirmModal, showPauseModal, showResultsModal } from './ui/ResultsOverlay.js';

type AppScreen = 'menu' | 'solo' | 'online_hub' | 'online_lobby' | 'online_game';

interface DebugApi {
  screen: () => AppScreen;
  fps: () => number;
  perfStats: () => StagePerfStats;
  qualityTier: () => string;
  audioSettings: () => { muted: boolean; masterVolume: number; sfxVolume: number; ambienceVolume: number };
  setCloseup: (enabled: boolean) => void;
  setCloseupTarget: (target: 'none' | 'water' | 'casing' | 'rings' | 'button') => void;
  soloDropRing: (ringIndex: number, pegIndex: 0 | 1) => void;
  soloStep: (steps: number) => void;
  solo: () => {
    phase: string;
    placedCount: number;
    elapsedMs: number;
    rings: Array<{ x: number; y: number; z: number; placedPeg: number }>;
  } | null;
  online: () => {
    roomCode: string;
    phase: string;
    localPlaced: number;
    opponentPlaced: number;
    winnerSessionId: string;
    winReason: string;
    sessionId: string;
    rttMs: number;
    localRings: Array<{ x: number; y: number; z: number; placedPeg: number }>;
    opponentRings: Array<{ x: number; y: number; z: number; placedPeg: number }>;
  };
}

declare global {
  interface Window {
    __WATERFUL_DEBUG__?: DebugApi;
  }
}

class WaterfulApp {
  private identity: PlayerIdentity = loadIdentity();
  private sound = new SoundEngine({
    muted: this.identity.muted,
    masterVolume: this.identity.masterVolume,
    sfxVolume: this.identity.sfxVolume,
    ambienceVolume: this.identity.ambienceVolume,
  });
  private stage: StageRenderer;
  private uiLayer: HTMLElement;
  private hud: GameHudView;
  private solo: SoloController;
  private net: NetworkClient;
  private online: OnlineController;

  private screen: AppScreen = 'menu';
  private soloDifficulty: DifficultyId = 'classic';
  private serverStatus: ServerHealthState = 'checking';
  private serverHealth: ServerHealthSnapshot = {
    state: 'checking',
    activeRooms: 0,
    maxRooms: 40,
    playersOnline: 0,
    waitingPublicRooms: 0,
  };
  private hubPollTimer: ReturnType<typeof setInterval> | null = null;
  private waitingSinceMs = 0;
  private waitingNudgeShown = false;
  private waitingNudgeTimer: ReturnType<typeof setTimeout> | null = null;
  private hubError = '';
  private hubBusy = false;
  private hubBusyAction: 'create' | 'join' | 'quick' | null = null;
  private hubSearching = false;
  private soloLoading = false;
  private lastReadyClickAt = 0;
  private lastRematchClickAt = 0;
  private prefillCode = '';
  private lobbyCopiedHint = '';
  private shareHint = '';
  private connStatus: ConnectionStatus = 'idle';
  private connDetail = '';
  private lastNoticeText = '';
  private lastNoticeDanger = false;
  private lastOnlineSnap: OnlineViewSnapshot | null = null;
  private closeModal: (() => void) | null = null;
  private closeAudioModal: (() => void) | null = null;
  private noticeClearTimer: ReturnType<typeof setTimeout> | null = null;
  private lastFrameMs = performance.now();
  private lastGameRenderMs = 0;
  private lastHeroRenderMs = 0;
  private rafId = 0;
  private keyHeld: [boolean, boolean] = [false, false];
  private hudHeld: [boolean, boolean] = [false, false];
  private canvasPointers = new Map<number, PumpSide>();
  private effectivePump: [boolean, boolean] = [false, false];
  private lastFinishedRoomPhase = '';

  constructor(canvas: HTMLCanvasElement, uiLayer: HTMLElement) {
    this.uiLayer = uiLayer;
    this.stage = new StageRenderer(canvas, this.identity.shellTheme, (lost) => {
      this.showTransientNotice(
        lost ? 'Graphics context paused — restoring...' : 'Graphics restored!',
        lost
      );
    });
    this.hud = new GameHudView(uiLayer);

    this.solo = new SoloController(this.stage, this.sound, {
      onHudUpdate: (snap, phase, countdownVal) => {
        if (this.screen !== 'solo') return;
        this.hud.update({
          mode: 'solo',
          targetRings: RING_COUNT,
          local: {
            nickname: effectiveNickname(this.identity),
            avatarSeed: this.identity.avatarSeed,
            placedCount: snap.placedCount,
            connected: true,
          },
          elapsedMs: snap.elapsedMs,
          countdownVal: phase === 'countdown' ? countdownVal : 0,
        });
      },
      onFinished: (elapsedMs, diff) => {
        const roundedMs = Math.round(elapsedMs);
        trackEvent('match_completed', { mode: 'solo', difficulty: diff, elapsedMs: roundedMs });
        const isBest = recordBestTime(this.identity, diff, roundedMs);
        this.clearModal();
        this.closeModal = showResultsModal(this.uiLayer, {
          mode: 'solo',
          title: isBest ? 'New Best Time!' : 'All Rings Home!',
          subtitle: `${PHYSICS_PRESETS[diff].label} Solo • Best: ${formatTime(this.identity.bestTimes[diff] ?? roundedMs)}`,
          localName: effectiveNickname(this.identity),
          localPlaced: RING_COUNT,
          localTimeMs: roundedMs,
          targetRings: RING_COUNT,
          isWinner: true,
          matchDurationMs: roundedMs,
          primaryLabel: 'Play Again',
          exitLabel: 'Menu',
          onPrimary: () => {
            this.clearModal();
            this.startSolo(diff);
          },
          onExit: () => {
            this.clearModal();
            this.goMenu();
          },
        });
      },
    });

    this.net = new NetworkClient({
      onStateChange: (state) => {
        const view = this.online.handleState(state);
        this.lastOnlineSnap = view;
        this.handleOnlineView(view);
      },
      onConnectionStatus: (status, detail) => {
        this.connStatus = status;
        this.connDetail = detail || '';
        this.refreshNoticeBanner();
      },
      onRingPlaced: (evt) => this.online.handleRingPlaced(evt),
      onCollision: (evt) => {
        if (evt.sessionId === this.net.getSessionId()) {
          this.sound.playRingClink(evt.intensity);
        }
      },
      onNotice: (evt) => {
        this.showTransientNotice(evt.message, evt.kind === 'warning' || evt.kind === 'error');
      },
      onPing: (rttMs) => {
        if (this.screen === 'online_game') {
          this.hud.update({ targetRings: this.lastOnlineSnap?.targetRings ?? RING_COUNT, rttMs });
        }
      },
      onLeaveFinal: (code) => {
        if (this.screen === 'online_lobby' || this.screen === 'online_game') {
          this.clearWaitingNudge();
          this.clearModal();
          this.resetAllPumpSources();
          this.hubSearching = false;
          this.hubBusy = false;
          this.hubBusyAction = null;
          this.updateUrl('/');
          this.hubError =
            code === CLOSE_CODE_ROOM_EXPIRED
              ? 'Room expired after inactivity with no opponent. Create a new match or try Play Solo!'
              : code === 1006 || code === 1012 || code === 1013
              ? 'Connection lost or server restarted. Please try again.'
              : 'Disconnected from match room.';
          this.goOnlineHub();
        }
      },
    });

    this.online = new OnlineController(this.net, this.stage, this.sound);

    this.seedHeroPreviewRings();
    this.bindGlobalEvents();
    this.installDebugApi();
    this.lastFrameMs = performance.now();
    this.rafId = requestAnimationFrame((ms) => this.loop(ms));
  }

  private seedHeroPreviewRings(): void {
    const poses = INITIAL_RING_POSES.map((p, i) => ({
      x: i === 2 ? -1.15 : i === 3 ? 1.15 : p.x,
      y: i === 2 ? 1.18 : i === 3 ? 1.18 : p.y + 0.35 + Math.sin(i) * 0.45,
      z: p.z,
      qx: i === 2 || i === 3 ? 0 : Math.sin(i * 0.4) * 0.22,
      qy: 0,
      qz: i === 2 || i === 3 ? 0 : Math.cos(i * 0.3) * 0.16,
      qw: 0.96,
      placedPeg: i === 2 ? 0 : i === 3 ? 1 : -1,
    }));
    this.stage.syncLocal(poses, 0.22, 0.14);
  }

  async boot(): Promise<void> {
    const match = window.location.pathname.match(/^\/play\/([A-Za-z0-9]+)/i);
    this.setNoIndexMeta(Boolean(match));

    // Attempt seamless active-match reconnection BEFORE falling into a fresh join flow
    const savedCode = this.net.getSavedReconnectCode();
    const urlCode = match ? sanitizeRoomCode(match[1]) : '';
    if (savedCode && (!urlCode || urlCode === savedCode)) {
      const room = await this.net.tryReconnectFromSession();
      if (room) {
        this.updateUrl(`/play/${room.roomId}`);
        return;
      }
    }

    if (urlCode) {
      this.prefillCode = urlCode;
      this.goOnlineHub();
      if (this.identity.nickname.trim().length > 0) {
        void this.handleJoinCode(urlCode);
      }
      return;
    }

    this.goMenu();
    trackEvent('landing_view');
  }

  private setNoIndexMeta(noindex: boolean): void {
    let el = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (noindex) {
      if (!el) {
        el = document.createElement('meta');
        el.name = 'robots';
        document.head.appendChild(el);
      }
      el.content = 'noindex, nofollow';
    } else if (el) {
      el.remove();
    }
  }

  private openAudioSettings(): void {
    this.sound.unlock();
    this.closeAudioSettings();
    this.closeAudioModal = showAudioSettingsModal(this.uiLayer, {
      settings: this.sound.getSettings(),
      onChange: (next) => {
        if (next.muted !== undefined) {
          this.sound.setMuted(next.muted);
          this.identity.muted = next.muted;
        }
        if (next.masterVolume !== undefined) {
          this.sound.setMasterVolume(next.masterVolume);
          this.identity.masterVolume = next.masterVolume;
        }
        if (next.sfxVolume !== undefined) {
          this.sound.setSfxVolume(next.sfxVolume);
          this.identity.sfxVolume = next.sfxVolume;
        }
        if (next.ambienceVolume !== undefined) {
          this.sound.setAmbienceVolume(next.ambienceVolume);
          this.identity.ambienceVolume = next.ambienceVolume;
        }
        saveIdentity(this.identity);
        if (this.screen === 'solo' || this.screen === 'online_game') {
          this.hud.update({ targetRings: this.lastOnlineSnap?.targetRings ?? RING_COUNT, muted: this.sound.isMuted() });
        }
      },
      onClose: () => {
        this.closeAudioSettings();
        if (this.screen === 'menu') this.renderMenu();
      },
    });
  }

  private closeAudioSettings(): void {
    if (this.closeAudioModal) {
      this.closeAudioModal();
      this.closeAudioModal = null;
    }
  }

  private clearModal(): void {
    if (this.closeModal) {
      this.closeModal();
      this.closeModal = null;
    }
  }

  private updateUrl(path: string): void {
    if (window.location.pathname !== path) {
      window.history.replaceState({}, '', path);
    }
    this.setNoIndexMeta(path.startsWith('/play/'));
  }

  private goMenu(): void {
    this.stopHubPoll();
    this.clearWaitingNudge();
    this.clearModal();
    this.closeAudioSettings();
    this.solo.dispose();
    this.hud.unmount();
    this.screen = 'menu';
    this.hubError = '';
    this.hubSearching = false;
    this.updateUrl('/');
    this.stage.setMode('hero');
    this.stage.localToy.stopVictoryCelebration();
    this.stage.setLocalShell(this.identity.shellTheme);
    this.seedHeroPreviewRings();
    this.renderMenu();
  }

  private renderMenu(): void {
    renderMenuScreen(
      this.uiLayer,
      this.identity,
      this.soloDifficulty,
      this.sound.isMuted(),
      (d) => {
        this.soloDifficulty = d;
        this.renderMenu();
      },
      {
        onPlaySolo: (d) => {
          this.sound.unlock();
          this.sound.playUiClick();
          void this.startSolo(d);
        },
        onOpenOnline: () => {
          this.sound.unlock();
          this.sound.playUiClick();
          this.goOnlineHub();
        },
        onOnlineIntent: () => this.net.warmServer(),
        onNicknameChange: (raw) => {
          this.identity.nickname = sanitizeNickname(raw, '');
          saveIdentity(this.identity);
        },
        onShellChange: (themeId) => {
          this.identity.shellTheme = themeId;
          saveIdentity(this.identity);
          this.stage.setLocalShell(themeId);
        },
        onToggleMute: () => {
          this.toggleMute();
          this.renderMenu();
        },
        onOpenAudioSettings: () => this.openAudioSettings(),
      },
      this.soloLoading
    );
  }

  private async startSolo(difficulty: DifficultyId): Promise<void> {
    if (this.soloLoading) return;
    this.stopHubPoll();
    this.clearWaitingNudge();
    if (!this.solo.isPhysicsLoaded()) {
      this.soloLoading = true;
      if (this.screen === 'menu') this.renderMenu();
      try {
        await this.solo.prepare();
      } catch {
        this.soloLoading = false;
        if (this.screen === 'menu') this.renderMenu();
        this.showTransientNotice('Could not load physics engine. Please try again.', true);
        return;
      }
      this.soloLoading = false;
    }

    this.clearModal();
    this.closeAudioSettings();
    this.resetAllPumpSources();
    this.soloDifficulty = difficulty;
    this.screen = 'solo';
    this.updateUrl('/');
    this.stage.setMode('solo');
    this.stage.setLocalShell(this.identity.shellTheme);
    trackEvent('play_solo', { difficulty });

    this.hud.mount({
      mode: 'solo',
      local: {
        nickname: effectiveNickname(this.identity),
        avatarSeed: this.identity.avatarSeed,
        placedCount: 0,
        connected: true,
      },
      opponent: null,
      targetRings: RING_COUNT,
      elapsedMs: 0,
      rttMs: 0,
      muted: this.sound.isMuted(),
      noticeText: '',
      noticeDanger: false,
      countdownVal: 3,
      onPump: (side, on) => {
        this.sound.unlock();
        this.hudHeld[side] = on;
        this.syncPumpSource(side);
      },
      onToggleMute: () => {
        this.toggleMute();
        this.hud.update({ targetRings: RING_COUNT, muted: this.sound.isMuted() });
      },
      onOpenAudioSettings: () => this.openAudioSettings(),
      onPauseOrForfeit: () => {
        if (this.solo.getPhase() === 'paused' || this.solo.getPhase() === 'finished') return;
        this.releaseAllPumps();
        this.solo.pause();
        this.clearModal();
        this.closeModal = showPauseModal(
          this.uiLayer,
          () => {
            this.clearModal();
            this.solo.resume();
          },
          () => {
            this.clearModal();
            void this.startSolo(this.soloDifficulty);
          },
          () => {
            this.clearModal();
            this.goMenu();
          }
        );
      },
      onHome: () => this.goMenu(),
    });

    await this.solo.start(difficulty);
  }

  private stopHubPoll(): void {
    if (this.hubPollTimer) {
      clearInterval(this.hubPollTimer);
      this.hubPollTimer = null;
    }
  }

  private startHubPoll(): void {
    this.stopHubPoll();
    const run = () => {
      if (this.screen !== 'online_hub' || document.hidden) return;
      void this.net.checkServerHealth(
        (status) => {
          this.serverStatus = status;
          this.updateHubStatusBadge();
        },
        (snap) => {
          this.serverHealth = snap;
          this.updateHubStatusBadge();
        }
      );
    };
    run();
    this.hubPollTimer = setInterval(run, 15_000);
  }

  private clearWaitingNudge(): void {
    this.waitingSinceMs = 0;
    this.waitingNudgeShown = false;
    if (this.waitingNudgeTimer) {
      clearTimeout(this.waitingNudgeTimer);
      this.waitingNudgeTimer = null;
    }
  }

  private goOnlineHub(): void {
    this.clearWaitingNudge();
    this.clearModal();
    this.closeAudioSettings();
    this.resetAllPumpSources();
    this.solo.dispose();
    this.hud.unmount();
    this.screen = 'online_hub';
    this.stage.setMode('hero');
    trackEvent('online_hub_open');
    this.renderHub();
    this.startHubPoll();
  }

  private updateHubStatusBadge(): void {
    if (this.screen !== 'online_hub') return;
    const badge = this.uiLayer.querySelector('#hub-server-status');
    if (badge) {
      const label =
        this.serverStatus === 'checking'
          ? 'Checking server...'
          : this.serverStatus === 'waking'
          ? 'Waking server...'
          : this.serverStatus === 'online'
          ? 'Server online'
          : 'Server unreachable';
      const dotClass =
        this.serverStatus === 'online'
          ? 'status-dot'
          : this.serverStatus === 'offline'
          ? 'status-dot offline'
          : 'status-dot warn pulse';
      badge.innerHTML = `<span class="${dotClass}"></span>${label}`;
    }
    const activityEl = this.uiLayer.querySelector('#hub-live-activity');
    if (activityEl) {
      const activity = formatLiveActivityMarkup(
        this.serverStatus === 'online' ? this.serverHealth : undefined
      );
      activityEl.className = activity.className;
      activityEl.innerHTML = activity.html;
    }
  }

  private renderHub(): void {
    renderOnlineHub(this.uiLayer, {
      identity: this.identity,
      serverStatus: this.serverStatus,
      healthSnap: this.serverHealth,
      searching: this.hubSearching,
      error: this.hubError,
      prefillCode: this.prefillCode,
      busy: this.hubBusy,
      busyAction: this.hubBusyAction,
      onNicknameChange: (raw) => {
        this.identity.nickname = sanitizeNickname(raw, '');
        saveIdentity(this.identity);
      },
      onCodeChange: (code) => {
        this.prefillCode = code;
      },
      onCreatePrivate: () => void this.handleCreatePrivate(),
      onJoinCode: (code) => void this.handleJoinCode(code),
      onQuickMatch: () => void this.handleQuickMatch(),
      onCancelSearch: () => void this.handleCancelSearch(),
      onPlaySolo: () => {
        this.sound.unlock();
        void this.net.leave();
        this.updateUrl('/');
        void this.startSolo(this.soloDifficulty);
      },
      onBack: () => {
        void this.net.leave();
        this.goMenu();
      },
    });
  }

  private joinOptions() {
    return {
      playerId: this.identity.playerId,
      nickname: effectiveNickname(this.identity),
      avatarSeed: this.identity.avatarSeed,
      shellTheme: this.identity.shellTheme,
    };
  }

  private async handleCreatePrivate(): Promise<void> {
    if (this.hubBusy) return;
    this.sound.unlock();
    this.hubError = '';
    this.hubBusy = true;
    this.hubBusyAction = 'create';
    this.renderHub();
    try {
      this.online.reset();
      const room = await this.net.createPrivateMatch(this.joinOptions());
      trackEvent('room_created');
      this.updateUrl(`/play/${room.roomId}`);
      this.screen = 'online_lobby';
    } catch (err) {
      this.hubError = err instanceof Error ? err.message : 'Could not create match.';
    } finally {
      this.hubBusy = false;
      this.hubBusyAction = null;
      if (this.screen === 'online_hub') this.renderHub();
    }
  }

  private async handleJoinCode(rawCode: string): Promise<void> {
    if (this.hubBusy) return;
    this.sound.unlock();
    const code = sanitizeRoomCode(rawCode);
    this.prefillCode = rawCode.toUpperCase().slice(0, 6);
    if (!code) {
      this.hubError = 'Enter a valid 6-character room code.';
      this.renderHub();
      return;
    }
    this.hubError = '';
    this.hubBusy = true;
    this.hubBusyAction = 'join';
    this.renderHub();
    try {
      this.online.reset();
      const room = await this.net.joinByCode(code, this.joinOptions());
      trackEvent('room_joined');
      this.updateUrl(`/play/${room.roomId}`);
      this.screen = 'online_lobby';
    } catch (err) {
      this.hubError = err instanceof Error ? err.message : 'Could not join room.';
    } finally {
      this.hubBusy = false;
      this.hubBusyAction = null;
      if (this.screen === 'online_hub') this.renderHub();
    }
  }

  private async handleQuickMatch(): Promise<void> {
    if (this.hubBusy || this.hubSearching) return;
    this.sound.unlock();
    this.hubError = '';
    this.hubBusy = true;
    this.hubBusyAction = 'quick';
    this.hubSearching = true;
    this.renderHub();
    try {
      this.online.reset();
      const room = await this.net.quickMatch(this.joinOptions());
      trackEvent('quick_match_join');
      this.updateUrl(`/play/${room.roomId}`);
      this.screen = 'online_lobby';
      this.hubSearching = false;
    } catch (err) {
      this.hubSearching = false;
      this.hubError = err instanceof Error ? err.message : 'Could not reach matchmaking server.';
      this.renderHub();
    } finally {
      this.hubBusy = false;
      this.hubBusyAction = null;
    }
  }

  private async handleCancelSearch(): Promise<void> {
    this.hubSearching = false;
    await this.net.leave();
    this.renderHub();
  }

  private handleOnlineView(view: OnlineViewSnapshot): void {
    if (view.phase === 'waiting' || view.phase === 'lobby') {
      this.stopHubPoll();
      this.clearModal();
      this.hud.unmount();
      this.screen = 'online_lobby';
      this.stage.setMode('hero');
      if (view.phase === 'waiting' && !view.opponent) {
        if (!this.waitingSinceMs) {
          this.waitingSinceMs = Date.now();
          this.waitingNudgeTimer = setTimeout(() => {
            if (this.screen === 'online_lobby' && this.lastOnlineSnap && !this.lastOnlineSnap.opponent) {
              this.waitingNudgeShown = true;
              this.renderLobby(this.lastOnlineSnap);
            }
          }, 25_000);
        }
      } else {
        this.clearWaitingNudge();
      }
      this.renderLobby(view);
      return;
    }

    this.stopHubPoll();
    this.clearWaitingNudge();

    if (this.screen !== 'online_game') {
      this.screen = 'online_game';
      this.stage.setMode('online');
      this.hud.mount({
        mode: 'online',
        local: {
          nickname: view.local?.nickname ?? effectiveNickname(this.identity),
          avatarSeed: view.local?.avatarSeed ?? this.identity.avatarSeed,
          placedCount: view.local?.placedCount ?? 0,
          connected: view.local?.connected ?? true,
          shellColor: this.identity.shellTheme,
        },
        opponent: view.opponent
          ? {
              nickname: view.opponent.nickname,
              avatarSeed: view.opponent.avatarSeed,
              placedCount: view.opponent.placedCount,
              connected: view.opponent.connected,
              shellColor: view.opponent.shellTheme === this.identity.shellTheme ? 'cobalt' : view.opponent.shellTheme,
            }
          : null,
        targetRings: view.targetRings,
        elapsedMs: view.elapsedMs,
        rttMs: this.net.getRttMs(),
        muted: this.sound.isMuted(),
        noticeText: '',
        noticeDanger: false,
        countdownVal: view.phase === 'countdown' ? view.countdownValue : 0,
        onPump: (side, on) => {
          this.sound.unlock();
          this.hudHeld[side] = on;
          this.syncPumpSource(side);
        },
        onToggleMute: () => {
          this.toggleMute();
          this.hud.update({ targetRings: view.targetRings, muted: this.sound.isMuted() });
        },
        onOpenAudioSettings: () => this.openAudioSettings(),
        onPauseOrForfeit: () => {
          if (view.phase === 'finished') return;
          this.clearModal();
          this.closeModal = showForfeitConfirmModal(
            this.uiLayer,
            () => {
              this.clearModal();
              this.net.forfeit();
            },
            () => {
              this.clearModal();
            }
          );
        },
        onHome: () => {
          void this.net.leave();
          this.goMenu();
        },
      });
    }

    this.hud.update({
      mode: 'online',
      targetRings: view.targetRings,
      local: view.local
        ? {
            nickname: view.local.nickname,
            avatarSeed: view.local.avatarSeed,
            placedCount: view.local.placedCount,
            connected: view.local.connected,
          }
        : undefined,
      opponent: view.opponent
        ? {
            nickname: view.opponent.nickname,
            avatarSeed: view.opponent.avatarSeed,
            placedCount: view.opponent.placedCount,
            connected: view.opponent.connected,
          }
        : undefined,
      elapsedMs: view.elapsedMs,
      rttMs: this.net.getRttMs(),
      countdownVal: view.phase === 'countdown' ? view.countdownValue : 0,
    });
    this.refreshNoticeBanner();

    if (view.phase === 'finished') {
      if (this.lastFinishedRoomPhase !== 'finished') {
        this.lastFinishedRoomPhase = 'finished';
        trackEvent('match_completed', { mode: 'online', reason: view.winReason });
      }
      this.renderOnlineResults(view);
    } else {
      this.lastFinishedRoomPhase = view.phase;
      if (!this.uiLayer.querySelector('#forfeit-confirm-modal')) {
        this.clearModal();
      }
    }
  }

  private renderLobby(view: OnlineViewSnapshot): void {
    renderMatchLobby(this.uiLayer, {
      snap: view,
      mySessionId: this.net.getSessionId(),
      copiedHint: this.lobbyCopiedHint,
      showWaitingNudge: this.waitingNudgeShown,
      onPlaySolo: () => {
        this.sound.unlock();
        void this.net.leave();
        this.updateUrl('/');
        void this.startSolo(this.soloDifficulty);
      },
      onToggleReady: () => {
        const now = Date.now();
        if (now - this.lastReadyClickAt < 300) return;
        this.lastReadyClickAt = now;
        this.sound.unlock();
        this.net.setReady(!view.local?.ready);
      },
      onCopyCode: () => {
        void this.copyText(view.roomCode, 'Room code copied!');
      },
      onCopyLink: () => {
        void this.copyText(`${window.location.origin}/play/${view.roomCode}`, 'Invite link copied!');
      },
      onShareLink: () => {
        const url = `${window.location.origin}/play/${view.roomCode}`;
        void navigator
          .share?.({
            title: 'Waterful — Play Me Online!',
            text: `Join my Waterful 3D ring toss match! Code: ${view.roomCode}`,
            url,
          })
          .catch(() => {});
      },
      onLeave: () => {
        void this.net.leave();
        this.updateUrl('/');
        this.goOnlineHub();
      },
    });
  }

  private renderOnlineResults(view: OnlineViewSnapshot): void {
    const mySid = this.net.getSessionId();
    const isDraw = view.winReason === 'draw';
    const isWinner = !isDraw && view.winnerSessionId === mySid;

    const title = isDraw ? "It's a Draw!" : isWinner ? 'Victory!' : 'Defeat';
    const reasonMap: Record<string, string> = {
      completed: isWinner ? 'You landed all rings first!' : `${view.opponent?.nickname ?? 'Opponent'} finished first.`,
      forfeit: isWinner ? 'Your opponent forfeited.' : 'You forfeited the match.',
      disconnect: isWinner ? 'Your opponent disconnected.' : 'Connection lost.',
      draw: 'Exact same finish tick!',
    };
    const subtitle = reasonMap[view.winReason] || 'Match complete.';

    const iRequested = Boolean(view.local?.rematchRequested);
    const oppRequested = Boolean(view.opponent?.rematchRequested);
    const oppConnected = Boolean(view.opponent?.connected);
    const rematchStatusText = !oppConnected
      ? 'Opponent left the room.'
      : iRequested && !oppRequested
      ? 'Waiting for opponent to accept rematch...'
      : oppRequested && !iRequested
      ? `${view.opponent?.nickname ?? 'Opponent'} wants a rematch!`
      : '';

    this.clearModal();
    this.closeModal = showResultsModal(this.uiLayer, {
      mode: 'online',
      title,
      subtitle,
      localName: view.local?.nickname ?? 'You',
      localPlaced: view.local?.placedCount ?? 0,
      localTimeMs: view.local?.finishTimeMs ?? 0,
      opponentName: view.opponent?.nickname ?? 'Opponent',
      opponentPlaced: view.opponent?.placedCount ?? 0,
      opponentTimeMs: view.opponent?.finishTimeMs ?? 0,
      targetRings: view.targetRings,
      isWinner,
      isDraw,
      matchDurationMs: view.elapsedMs,
      rematchStatusText,
      rematchDisabled: !oppConnected || iRequested,
      shareHint: this.shareHint,
      primaryLabel: iRequested ? 'Waiting...' : 'Rematch',
      onPrimary: () => {
        const now = Date.now();
        if (now - this.lastRematchClickAt < 300) return;
        this.lastRematchClickAt = now;
        trackEvent('rematch_requested');
        this.net.requestRematch();
      },
      onShare: () => {
        const text = `Waterful Online Match (${view.roomCode})\n${view.local?.nickname ?? 'Me'}: ${view.local?.placedCount ?? 0}/${view.targetRings} vs ${view.opponent?.nickname ?? 'Opponent'}: ${view.opponent?.placedCount ?? 0}/${view.targetRings}\nResult: ${title} in ${formatTime(view.elapsedMs)}`;
        void this.copyText(text, 'Result copied to clipboard!', true);
      },
      exitLabel: 'Back to Lobby',
      onExit: () => {
        this.clearModal();
        void this.net.leave();
        this.goOnlineHub();
      },
    });
  }

  private async copyText(text: string, label: string, isShare = false): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback ignored on restricted headless clipboards
    }
    if (isShare) {
      this.shareHint = label;
      if (this.lastOnlineSnap?.phase === 'finished') this.renderOnlineResults(this.lastOnlineSnap);
      setTimeout(() => {
        this.shareHint = '';
        if (this.lastOnlineSnap?.phase === 'finished') this.renderOnlineResults(this.lastOnlineSnap);
      }, 2200);
    } else {
      this.lobbyCopiedHint = label;
      if (this.lastOnlineSnap && this.screen === 'online_lobby') this.renderLobby(this.lastOnlineSnap);
      setTimeout(() => {
        this.lobbyCopiedHint = '';
        if (this.lastOnlineSnap && this.screen === 'online_lobby') this.renderLobby(this.lastOnlineSnap);
      }, 2200);
    }
  }

  private showTransientNotice(text: string, danger = false): void {
    this.lastNoticeText = text;
    this.lastNoticeDanger = danger;
    this.refreshNoticeBanner();
    if (this.noticeClearTimer) clearTimeout(this.noticeClearTimer);
    this.noticeClearTimer = setTimeout(() => {
      this.lastNoticeText = '';
      this.refreshNoticeBanner();
    }, 3500);
  }

  private refreshNoticeBanner(): void {
    if (this.screen !== 'online_game') return;
    let text = this.lastNoticeText;
    let danger = this.lastNoticeDanger;

    if (this.connStatus === 'reconnecting') {
      text = this.connDetail || 'Connection lost — reconnecting...';
      danger = true;
    } else if (
      this.lastOnlineSnap?.opponent &&
      !this.lastOnlineSnap.opponent.connected &&
      this.lastOnlineSnap.phase === 'playing'
    ) {
      const remSec = Math.max(
        0,
        Math.ceil((this.lastOnlineSnap.opponent.disconnectedUntilMs - Date.now()) / 1000)
      );
      text = `Opponent disconnected — waiting (${remSec}s)...`;
      danger = true;
    }

    this.hud.update({
      targetRings: this.lastOnlineSnap?.targetRings ?? RING_COUNT,
      noticeText: text,
      noticeDanger: danger,
    });
  }

  private toggleMute(): void {
    const next = !this.sound.isMuted();
    this.sound.setMuted(next);
    this.identity.muted = next;
    saveIdentity(this.identity);
  }

  private isCanvasSideHeld(side: PumpSide): boolean {
    for (const s of this.canvasPointers.values()) {
      if (s === side) return true;
    }
    return false;
  }

  private resetAllPumpSources(): void {
    this.keyHeld = [false, false];
    this.hudHeld = [false, false];
    this.canvasPointers.clear();
    this.effectivePump = [false, false];
  }

  private releaseAllPumps(): void {
    this.keyHeld = [false, false];
    this.hudHeld = [false, false];
    this.canvasPointers.clear();
    this.syncPumpSource(0);
    this.syncPumpSource(1);
  }

  private syncPumpSource(side: PumpSide): void {
    const next = this.keyHeld[side] || this.hudHeld[side] || this.isCanvasSideHeld(side);
    if (next === this.effectivePump[side]) return;
    this.effectivePump[side] = next;
    this.hud.setPumpActive(side, next);
    if (this.screen === 'solo') {
      this.solo.setPump(side, next);
    } else if (this.screen === 'online_game') {
      this.online.setPump(side, next);
    }
  }

  private bindGlobalEvents(): void {
    window.addEventListener('resize', () => {
      this.stage.resize();
      if (this.screen === 'online_game' && this.lastOnlineSnap) {
        this.hud.update({ mode: 'online', targetRings: this.lastOnlineSnap.targetRings });
      }
    });

    window.addEventListener('pointermove', (e) => {
      const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
      this.stage.setSway(nx, ny);
    });

    document.addEventListener('visibilitychange', () => {
      this.sound.setHidden(document.hidden);
      if (document.hidden) {
        this.releaseAllPumps();
        if (this.screen === 'solo' && this.solo.getPhase() === 'playing') {
          this.solo.pause();
          this.clearModal();
          this.closeModal = showPauseModal(
            this.uiLayer,
            () => {
              this.clearModal();
              this.solo.resume();
            },
            () => {
              this.clearModal();
              void this.startSolo(this.soloDifficulty);
            },
            () => {
              this.clearModal();
              this.goMenu();
            }
          );
        }
      }
    });

    window.addEventListener('popstate', () => {
      const m = window.location.pathname.match(/^\/play\/([A-Za-z0-9]+)/i);
      if (m) {
        const code = sanitizeRoomCode(m[1]);
        if (code && this.screen !== 'online_lobby' && this.screen !== 'online_game') {
          this.prefillCode = code;
          this.goOnlineHub();
        }
      } else if (this.screen !== 'menu') {
        void this.net.leave();
        this.goMenu();
      }
    });

    window.addEventListener('pointerdown', () => this.sound.unlock(), { once: false });

    const mapKey = (e: KeyboardEvent): PumpSide | null => {
      const k = e.key.toLowerCase();
      if (k === 'a' || k === 'arrowleft') return 0;
      if (k === 'd' || k === 'arrowright') return 1;
      return null;
    };

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.closeAudioModal) {
          this.closeAudioSettings();
          if (this.screen === 'menu') this.renderMenu();
          return;
        }
        if (this.uiLayer.querySelector('#forfeit-confirm-modal')) {
          this.clearModal();
          return;
        }
        if (this.uiLayer.querySelector('#pause-modal') && this.screen === 'solo') {
          this.clearModal();
          this.solo.resume();
          return;
        }
      }
      if (document.activeElement?.tagName === 'INPUT') return;
      const side = mapKey(e);
      if (side === null || e.repeat) return;
      this.sound.unlock();
      if (!this.keyHeld[side]) {
        this.keyHeld[side] = true;
        this.syncPumpSource(side);
      }
    });

    window.addEventListener('keyup', (e) => {
      const side = mapKey(e);
      if (side === null) return;
      this.keyHeld[side] = false;
      this.syncPumpSource(side);
    });

    window.addEventListener('blur', () => {
      this.releaseAllPumps();
    });

    // Direct 3D physical yellow dome raycasting on the game canvas (works in Solo, Online & playful Hero Menu!)
    const canvas = this.stage.canvas;
    canvas.addEventListener('pointerdown', (e) => {
      const side = this.stage.hitTestLocalPump(e.clientX, e.clientY);
      if (side === null) return;
      e.preventDefault();
      this.sound.unlock();
      if (this.screen === 'menu' || this.screen === 'online_hub' || this.screen === 'online_lobby') {
        this.stage.localToy.setPumpVisual(side, true);
        this.sound.playPumpPress(side);
        setTimeout(() => this.stage.localToy.setPumpVisual(side, false), 150);
        return;
      }
      if (this.screen !== 'solo' && this.screen !== 'online_game') return;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignored on synthetic pointer events
      }
      this.canvasPointers.set(e.pointerId, side);
      this.syncPumpSource(side);
    });

    const releaseCanvasPointer = (e: PointerEvent) => {
      const side = this.canvasPointers.get(e.pointerId);
      if (side === undefined) return;
      this.canvasPointers.delete(e.pointerId);
      this.syncPumpSource(side);
    };
    canvas.addEventListener('pointerup', releaseCanvasPointer);
    canvas.addEventListener('pointercancel', releaseCanvasPointer);
    canvas.addEventListener('lostpointercapture', releaseCanvasPointer);

    window.addEventListener('contextmenu', (e) => {
      if ((e.target as HTMLElement)?.closest('.pump-btn')) e.preventDefault();
    });
  }

  private installDebugApi(): void {
    if (!import.meta.env.DEV && import.meta.env.VITE_ENABLE_QA !== 'true') {
      return;
    }
    window.__WATERFUL_DEBUG__ = {
      screen: () => this.screen,
      fps: () => this.stage.getFps(),
      perfStats: () => this.stage.getPerfStats(),
      qualityTier: () => this.stage.getQualityTier(),
      audioSettings: () => this.sound.getSettings(),
      setCloseup: (enabled) => {
        this.stage.localToy.setCloseupMode(enabled);
      },
      setCloseupTarget: (target) => {
        this.stage.localToy.setCloseupTarget(target);
      },
      soloDropRing: (ringIndex, pegIndex) => {
        if (this.screen === 'solo') this.solo.dropRingOnPegForQa(ringIndex, pegIndex);
      },
      soloStep: (steps) => {
        if (this.screen === 'solo') this.solo.stepForQa(steps);
      },
      solo: () => {
        const s = this.solo.getSnapshot();
        if (!s) return null;
        return {
          phase: this.solo.getPhase(),
          placedCount: s.placedCount,
          elapsedMs: s.elapsedMs,
          rings: s.rings.map((r) => ({ x: r.x, y: r.y, z: r.z, placedPeg: r.placedPeg })),
        };
      },
      online: () => {
        const o = this.online.getLatestSnapshot();
        return {
          ...o,
          sessionId: this.net.getSessionId(),
          rttMs: this.net.getRttMs(),
          localRings: o.localRings.map((r) => ({ x: r.x, y: r.y, z: r.z, placedPeg: r.placedPeg })),
          opponentRings: o.opponentRings.map((r) => ({ x: r.x, y: r.y, z: r.z, placedPeg: r.placedPeg })),
        };
      },
    };
  }

  private loop(ms: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (ms - this.lastFrameMs) / 1000));
    this.lastFrameMs = ms;

    if (!document.hidden) {
      if (this.screen === 'solo') {
        this.solo.update(dt, ms);
        if (!this.stage.isSoftwareRenderer() || ms - this.lastGameRenderMs >= 90) {
          this.lastGameRenderMs = ms;
          this.stage.render(dt);
        }
      } else if (this.screen === 'online_game') {
        this.online.update(dt, ms);
        if (this.lastOnlineSnap?.opponent && !this.lastOnlineSnap.opponent.connected) {
          this.refreshNoticeBanner();
        }
        if (!this.stage.isSoftwareRenderer() || ms - this.lastGameRenderMs >= 90) {
          this.lastGameRenderMs = ms;
          this.stage.render(dt);
        }
      } else {
        const minGap = this.stage.isSoftwareRenderer() ? 220 : 0;
        if (ms - this.lastHeroRenderMs >= minGap) {
          this.lastHeroRenderMs = ms;
          this.stage.render(dt);
        }
      }
    }

    this.rafId = requestAnimationFrame((nextMs) => this.loop(nextMs));
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.stopHubPoll();
    this.clearWaitingNudge();
    this.sound.dispose();
    this.solo.dispose();
    this.stage.dispose();
  }
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('stage-canvas') as HTMLCanvasElement;
  const uiLayer = document.getElementById('ui-layer') as HTMLElement;
  try {
    const app = new WaterfulApp(canvas, uiLayer);
    await app.boot();
  } catch (err) {
    console.error('[Waterful] Initialization failed:', err);
    uiLayer.innerHTML = `
      <div class="center-screen" style="justify-content:center;">
        <div class="card fallback-card interactive" role="alert">
          <h1 style="font-size:26px;font-weight:900;">WebGL Required</h1>
          <p>Waterful needs WebGL graphics to render the 3D water toy. Enable hardware acceleration or try a modern browser like Chrome, Safari, Edge, or Firefox.</p>
          <div class="modal-actions">
            <button class="btn btn-primary" onclick="location.reload()">Try Again</button>
            <a class="btn btn-ghost" href="/how-to-play/" style="text-decoration:none;">How to Play</a>
          </div>
        </div>
      </div>
    `;
  }
}

setTimeout(() => void bootstrap(), 0);
