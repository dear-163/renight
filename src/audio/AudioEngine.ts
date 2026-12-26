import { AudioEngineParams, DynamicScheduleInfo, DynamicScheduleStage } from '../types';
import {
  buildChimeWavBlob,
  buildDynamicWavBlobAsync,
  buildSilentWavBlob,
  buildStaticSleepWavBlob,
  DynamicWavSpec,
} from './wavSynth';

export class AudioEngine {
  // Persistent DOM <audio> elements (Native OS media pipeline — NEVER suspended on iOS/Android lock screen!)
  private mainAudioElement: HTMLAudioElement | null = null;
  private alarmAudioElement: HTMLAudioElement | null = null;
  private silentWavUrl: string | null = null;
  private activeMainBlobUrl: string | null = null;
  private activeAlarmBlobUrl: string | null = null;

  // Pre-baked 45-min Dynamic Track cache (0ms start when user taps Play)
  private cachedDynamicKey: string | null = null;
  private cachedDynamicBlobUrl: string | null = null;
  private pendingDynamicPromise: Promise<string> | null = null;
  private pendingDynamicKey: string | null = null;

  // Playback State
  private _isPlaying: boolean = false;
  private _isFadingOut: boolean = false;
  private _isBuildingTrack: boolean = false;
  private fadeTimerId: number | null = null;
  private fadeResolveCallback: (() => void) | null = null;
  private sliderDebounceId: number | null = null;
  private playGenerationId: number = 0;
  private params: AudioEngineParams;

  // Dynamic Entrainment Scheduler State
  private dynamicScheduleActive: boolean = false;
  private dynamicDemoMultiplier: number = 1.0;
  private dynamicTimerId: number | null = null;
  private lastPositionUpdateMs: number = 0;
  private onDynamicUpdateCallback: ((info: DynamicScheduleInfo) => void) | null = null;
  private onDynamicCompleteCallback: (() => void) | null = null;

  // MediaSession handler callbacks
  private onMediaPlayCallback: (() => void) | null = null;
  private onMediaPauseCallback: (() => void) | null = null;

  constructor(initialParams: AudioEngineParams) {
    this.params = { ...initialParams };
  }

  public get isPlaying(): boolean {
    return this._isPlaying;
  }

  public get isFadingOut(): boolean {
    return this._isFadingOut;
  }

  public get isBuildingTrack(): boolean {
    return this._isBuildingTrack;
  }

  public get isDynamicScheduleActive(): boolean {
    return this.dynamicScheduleActive;
  }

  private getDynamicSpecKey(spec: DynamicWavSpec): string {
    return `${Math.round(spec.carrierFreq)}|${spec.waveform}|${spec.mode}|${spec.masterVolume.toFixed(2)}|${spec.demoSpeed ? 1 : 0}`;
  }

  private configureAudioSession(type: 'playback' | 'auto'): void {
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) {
        nav.audioSession.type = type;
      }
    } catch (_) {}
  }

  private ensureSilentUrl(): string {
    if (!this.silentWavUrl) {
      this.silentWavUrl = URL.createObjectURL(buildSilentWavBlob(2));
    }
    return this.silentWavUrl;
  }

  private ensureAudioElements(): void {
    if (typeof document === 'undefined') return;

    if (!this.mainAudioElement) {
      const audio = document.createElement('audio');
      audio.setAttribute('playsinline', 'true');
      audio.setAttribute('webkit-playsinline', 'true');
      audio.preload = 'auto';
      audio.style.display = 'none';
      document.body.appendChild(audio);

      audio.addEventListener('ended', () => {
        if (this.dynamicScheduleActive && !audio.loop) {
          this.stopImmediate();
          if (this.onDynamicCompleteCallback) {
            this.onDynamicCompleteCallback();
          }
        }
      });

      this.mainAudioElement = audio;
    }

    if (!this.alarmAudioElement) {
      const alarm = document.createElement('audio');
      alarm.setAttribute('playsinline', 'true');
      alarm.setAttribute('webkit-playsinline', 'true');
      alarm.preload = 'auto';
      alarm.style.display = 'none';
      document.body.appendChild(alarm);
      this.alarmAudioElement = alarm;
    }
  }

  /**
   * Pre-bakes the default 45-min Dynamic Scheduler WAV in a background Web Worker
   * so tapping Play starts instantaneously in 0ms.
   */
  public prewarmDynamicTrack(): void {
    const spec: DynamicWavSpec = {
      carrierFreq: this.params.carrierFreq,
      waveform: this.params.waveform,
      mode: this.params.mode,
      masterVolume: this.params.masterVolume,
      demoSpeed: false,
    };
    const key = this.getDynamicSpecKey(spec);
    if (this.cachedDynamicKey === key && this.cachedDynamicBlobUrl) return;
    if (this.pendingDynamicKey === key && this.pendingDynamicPromise) return;

    this.getOrBuildDynamicUrl(spec).catch(() => {});
  }

  private getOrBuildDynamicUrl(spec: DynamicWavSpec): Promise<string> {
    const key = this.getDynamicSpecKey(spec);
    if (this.cachedDynamicKey === key && this.cachedDynamicBlobUrl) {
      return Promise.resolve(this.cachedDynamicBlobUrl);
    }
    if (this.pendingDynamicKey === key && this.pendingDynamicPromise) {
      return this.pendingDynamicPromise;
    }

    const promise = buildDynamicWavBlobAsync(spec).then((blob) => {
      const url = URL.createObjectURL(blob);
      if (this.cachedDynamicBlobUrl && this.cachedDynamicBlobUrl !== this.activeMainBlobUrl) {
        try { URL.revokeObjectURL(this.cachedDynamicBlobUrl); } catch (_) {}
      }
      this.cachedDynamicKey = key;
      this.cachedDynamicBlobUrl = url;
      if (this.pendingDynamicKey === key) {
        this.pendingDynamicKey = null;
        this.pendingDynamicPromise = null;
      }
      return url;
    });

    this.pendingDynamicKey = key;
    this.pendingDynamicPromise = promise;
    return promise;
  }

  /**
   * MUST be called SYNCHRONOUSLY inside user tap handler BEFORE any async work
   * so iOS Safari grants permanent background playback permission to <audio>.
   */
  public unlockAudioSync(): void {
    this.configureAudioSession('playback');
    this.ensureAudioElements();

    if (this.mainAudioElement && this.mainAudioElement.paused && !this._isPlaying) {
      try {
        const silentUrl = this.ensureSilentUrl();
        if (this.mainAudioElement.src !== silentUrl) {
          this.mainAudioElement.src = silentUrl;
        }
        this.mainAudioElement.loop = true;
        this.mainAudioElement.volume = 1.0;
        const p = this.mainAudioElement.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (_) {}
    }
  }

  /**
   * Unlocks the alarm <audio> element synchronously when user sets an alarm
   * so iOS allows alarm chime playback later without requiring a fresh tap.
   */
  public unlockAlarmSync(): void {
    this.configureAudioSession('playback');
    this.ensureAudioElements();
    if (this.alarmAudioElement && this.alarmAudioElement.paused) {
      try {
        this.alarmAudioElement.src = this.ensureSilentUrl();
        this.alarmAudioElement.loop = false;
        const p = this.alarmAudioElement.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            if (this.alarmAudioElement && this.alarmAudioElement.src === this.silentWavUrl) {
              this.alarmAudioElement.pause();
            }
          }).catch(() => {});
        }
      } catch (_) {}
    }
  }

  public updateMediaSession(title: string = 'Renight 晝夜音療', subtitle: string = '床頭揚聲器 (免耳機)'): void {
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        const iconUrl = typeof window !== 'undefined'
          ? new URL('./icon-512.png', window.location.href).href
          : './icon-512.png';
        navigator.mediaSession.metadata = new MediaMetadata({
          title,
          artist: subtitle,
          album: '神經科學慢波音療',
          artwork: [
            {
              src: iconUrl,
              sizes: '512x512',
              type: 'image/png'
            }
          ]
        });
        navigator.mediaSession.playbackState = 'playing';
      } catch (_) {}
    }
  }

  public setupMediaSessionHandlers(onPlay: () => void, onPause: () => void): void {
    this.onMediaPlayCallback = onPlay;
    this.onMediaPauseCallback = onPause;
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', () => this.onMediaPlayCallback?.());
        navigator.mediaSession.setActionHandler('pause', () => this.onMediaPauseCallback?.());
        navigator.mediaSession.setActionHandler('stop', () => this.onMediaPauseCallback?.());
      } catch (_) {}
    }
  }

  private clearFadeTimer(): void {
    if (this.fadeTimerId !== null) {
      clearInterval(this.fadeTimerId);
      this.fadeTimerId = null;
    }
    if (this.fadeResolveCallback) {
      const cb = this.fadeResolveCallback;
      this.fadeResolveCallback = null;
      cb();
    }
  }

  private setElementSourceAndPlay(
    audio: HTMLAudioElement,
    blobUrl: string,
    loop: boolean,
    seekSeconds: number = 0
  ): void {
    audio.loop = loop;
    audio.volume = 1.0; // Volume is baked into PCM samples so iOS hardware volume works accurately
    if (audio.src !== blobUrl) {
      audio.src = blobUrl;
    } else if (seekSeconds <= 0.2 && audio.currentTime > 0.5) {
      try { audio.currentTime = 0; } catch (_) {}
    }

    const startFromOffset = () => {
      if (seekSeconds > 0.2) {
        try {
          if (Number.isFinite(audio.duration) && seekSeconds < audio.duration) {
            audio.currentTime = seekSeconds;
          }
        } catch (_) {}
      }
      audio.play().catch((err) => {
        console.warn('Audio play warning:', err);
      });
    };

    if (seekSeconds > 0.2) {
      audio.load();
      const onMeta = () => {
        audio.removeEventListener('loadedmetadata', onMeta);
        startFromOffset();
      };
      audio.addEventListener('loadedmetadata', onMeta);
    } else {
      startFromOffset();
    }
  }

  public async start(_fadeDuration: number = 2.0): Promise<void> {
    this.clearFadeTimer();
    this.stopDynamicSchedule();
    this.configureAudioSession('playback');
    this.ensureAudioElements();

    const gen = ++this.playGenerationId;
    this._isFadingOut = false;

    const blob = buildStaticSleepWavBlob(this.params);
    const url = URL.createObjectURL(blob);

    if (gen !== this.playGenerationId) {
      URL.revokeObjectURL(url);
      return;
    }

    const oldUrl = this.activeMainBlobUrl;
    this.activeMainBlobUrl = url;

    if (this.mainAudioElement) {
      this.setElementSourceAndPlay(this.mainAudioElement, url, true, 0);
    }

    if (oldUrl && oldUrl !== this.cachedDynamicBlobUrl) {
      try { URL.revokeObjectURL(oldUrl); } catch (_) {}
    }

    this._isPlaying = true;
    this.updateMediaSession(
      'Renight 晝夜音療',
      this.params.mode === 'speaker' ? '床頭外放揚聲器 (免耳機)' : '立體聲耳機模式'
    );
  }

  public updateParams(newParams: Partial<AudioEngineParams>): void {
    const prevParams = { ...this.params };
    this.params = { ...this.params, ...newParams };

    if (!this._isPlaying) {
      // Refresh prewarm cache in background if carrier/mode/waveform/volume changed while idle
      if (
        newParams.carrierFreq !== undefined ||
        newParams.mode !== undefined ||
        newParams.waveform !== undefined ||
        newParams.masterVolume !== undefined
      ) {
        this.prewarmDynamicTrack();
      }
      return;
    }

    // If Dynamic Scheduler is running and user changed carrier/mode/waveform/masterVolume, rebuild & seek to exact current time
    if (this.dynamicScheduleActive) {
      if (
        newParams.carrierFreq !== undefined ||
        newParams.mode !== undefined ||
        newParams.waveform !== undefined ||
        newParams.masterVolume !== undefined
      ) {
        const resumeAt = this.mainAudioElement ? this.mainAudioElement.currentTime : 0;
        const isDemo = this.dynamicDemoMultiplier > 1.0;
        this.startDynamicSchedule(
          isDemo,
          this.onDynamicUpdateCallback || undefined,
          this.onDynamicCompleteCallback || undefined,
          resumeAt
        );
      }
      return;
    }

    // Static mode: debounce WAV regeneration (~150ms) so dragging sliders feels smooth & applies to lock-screen audio
    const changedAudio =
      newParams.carrierFreq !== undefined ||
      newParams.beatFreq !== undefined ||
      newParams.mode !== undefined ||
      newParams.waveform !== undefined ||
      newParams.modulationDepth !== undefined ||
      newParams.noiseType !== undefined ||
      newParams.noiseVolume !== undefined ||
      newParams.masterVolume !== undefined;

    if (changedAudio && prevParams) {
      if (this.sliderDebounceId !== null) {
        clearTimeout(this.sliderDebounceId);
      }
      this.sliderDebounceId = window.setTimeout(() => {
        this.sliderDebounceId = null;
        if (!this._isPlaying || this.dynamicScheduleActive) return;

        const blob = buildStaticSleepWavBlob(this.params);
        const url = URL.createObjectURL(blob);
        const oldUrl = this.activeMainBlobUrl;
        this.activeMainBlobUrl = url;

        if (this.mainAudioElement) {
          this.setElementSourceAndPlay(this.mainAudioElement, url, true, 0);
        }
        if (oldUrl && oldUrl !== this.cachedDynamicBlobUrl) {
          try { URL.revokeObjectURL(oldUrl); } catch (_) {}
        }
      }, 140);
    }
  }

  // =========================================================================
  // 4. Native HTML5 3-Stage Dynamic Entrainment Scheduler (45-Minute Track)
  // =========================================================================
  public async startDynamicSchedule(
    demoSpeed: boolean = false,
    onUpdate?: (info: DynamicScheduleInfo) => void,
    onComplete?: () => void,
    resumeAtSec: number = 0
  ): Promise<void> {
    this.clearFadeTimer();
    this.configureAudioSession('playback');
    this.ensureAudioElements();

    const gen = ++this.playGenerationId;
    this.dynamicScheduleActive = true;
    this.dynamicDemoMultiplier = demoSpeed ? 60.0 : 1.0;
    this.onDynamicUpdateCallback = onUpdate || null;
    this.onDynamicCompleteCallback = onComplete || null;
    this._isFadingOut = false;

    const spec: DynamicWavSpec = {
      carrierFreq: this.params.carrierFreq,
      waveform: this.params.waveform,
      mode: this.params.mode,
      masterVolume: this.params.masterVolume,
      demoSpeed,
    };

    const key = this.getDynamicSpecKey(spec);
    let url: string | null = null;
    if (this.cachedDynamicKey === key && this.cachedDynamicBlobUrl) {
      url = this.cachedDynamicBlobUrl;
    } else {
      // Unlock <audio> element synchronously right now before awaiting the Web Worker!
      this.unlockAudioSync();
      this._isBuildingTrack = true;
      url = await this.getOrBuildDynamicUrl(spec);
      this._isBuildingTrack = false;
    }

    if (gen !== this.playGenerationId || !this.dynamicScheduleActive || !url) {
      return;
    }

    const oldUrl = this.activeMainBlobUrl;
    this.activeMainBlobUrl = url;

    if (this.mainAudioElement) {
      this.setElementSourceAndPlay(this.mainAudioElement, url, false, resumeAtSec);
    }

    if (oldUrl && oldUrl !== this.cachedDynamicBlobUrl && oldUrl !== url) {
      try { URL.revokeObjectURL(oldUrl); } catch (_) {}
    }

    this._isPlaying = true;
    this.updateMediaSession(
      demoSpeed ? 'Renight 45秒試聽排程' : 'Renight 45分鐘動態入眠',
      this.params.mode === 'speaker' ? '床頭外放揚聲器 (免耳機)' : '立體聲耳機模式'
    );

    if (this.dynamicTimerId !== null) {
      clearInterval(this.dynamicTimerId);
    }

    this.dynamicTimerId = window.setInterval(() => {
      this.tickDynamicSchedule();
    }, 500);

    this.tickDynamicSchedule();
  }

  public stopDynamicSchedule(): void {
    if (this.dynamicTimerId !== null) {
      clearInterval(this.dynamicTimerId);
      this.dynamicTimerId = null;
    }
    this.dynamicScheduleActive = false;
    this._isBuildingTrack = false;
  }

  private tickDynamicSchedule(): void {
    if (!this.dynamicScheduleActive || !this._isPlaying) return;

    const currentMediaSec = this.mainAudioElement ? this.mainAudioElement.currentTime : 0;
    const sessionElapsedSec = currentMediaSec * this.dynamicDemoMultiplier;
    const totalDurationSec = 45 * 60;

    let stage: DynamicScheduleStage = 1;
    let stageName = '階段一：思緒降溫';
    let stageDescription = '透過 6.0 Hz 降至 4.0 Hz Theta 波與 40% 棕色噪聲安撫大腦飛旋思緒';
    let targetBeatFreq = 6.0;
    let targetModDepth = 0.35;
    let targetNoiseVol = 0.40;

    if (sessionElapsedSec <= 600) {
      stage = 1;
      const p = Math.min(1.0, Math.max(0.0, sessionElapsedSec / 600));
      targetBeatFreq = 6.0 - p * (6.0 - 4.0);
      targetModDepth = 0.35;
      targetNoiseVol = 0.40;
      stageName = '階段一：思緒降溫 (Theta 減壓)';
      stageDescription = `撫平飛旋思緒：大腦同步頻率從 6.0 Hz 降至 4.0 Hz (本階段剩餘 ${Math.round((1 - p) * 10)} 分鐘)。`;
    } else if (sessionElapsedSec <= 2400) {
      stage = 2;
      const p = Math.min(1.0, Math.max(0.0, (sessionElapsedSec - 600) / 1800));
      targetBeatFreq = 4.0 - p * (4.0 - 0.8);
      targetModDepth = 0.35 - p * (0.35 - 0.25);
      targetNoiseVol = 0.40 - p * (0.40 - 0.20);
      stageName = '階段二：深層睡眠誘導 (Delta 慢波)';
      stageDescription = `深層慢波誘導：律動降低至 ${targetBeatFreq.toFixed(1)} Hz Delta。棕色噪聲降至 ${Math.round(targetNoiseVol * 100)}% 避免聽覺疲勞。`;
    } else if (sessionElapsedSec <= totalDurationSec) {
      stage = 3;
      const p = Math.min(1.0, Math.max(0.0, (sessionElapsedSec - 2400) / 300));
      targetBeatFreq = 0.8;
      targetModDepth = 0.25 * (1 - p);
      targetNoiseVol = 0.20 * (1 - p);
      stageName = '階段三：無縫靜音退出';
      stageDescription = `無感平滑漸弱：剩餘 ${Math.round((1 - p) * 5)} 分鐘。聲音平順消退至寂靜，不驚擾睡眠。`;
    } else {
      this.stopImmediate();
      if (this.onDynamicCompleteCallback) {
        this.onDynamicCompleteCallback();
      }
      return;
    }

    // Update OS Lock Screen progress bar every ~5 seconds
    const nowMs = Date.now();
    if (
      nowMs - this.lastPositionUpdateMs > 5000 &&
      typeof navigator !== 'undefined' &&
      'mediaSession' in navigator &&
      'setPositionState' in navigator.mediaSession &&
      this.mainAudioElement &&
      Number.isFinite(this.mainAudioElement.duration) &&
      this.mainAudioElement.duration > 0
    ) {
      try {
        navigator.mediaSession.setPositionState({
          duration: this.mainAudioElement.duration,
          playbackRate: 1,
          position: Math.min(this.mainAudioElement.duration, this.mainAudioElement.currentTime),
        });
        this.lastPositionUpdateMs = nowMs;
      } catch (_) {}
    }

    this.params.beatFreq = targetBeatFreq;
    this.params.modulationDepth = targetModDepth;
    this.params.noiseVolume = targetNoiseVol;

    if (this.onDynamicUpdateCallback) {
      this.onDynamicUpdateCallback({
        enabled: true,
        stage,
        stageName,
        stageDescription,
        elapsedSeconds: sessionElapsedSec,
        totalDurationSeconds: totalDurationSec,
        currentBeatFreq: targetBeatFreq,
        currentModDepth: targetModDepth,
        currentNoiseVolume: targetNoiseVol,
        progressPercent: Math.min(100, (sessionElapsedSec / totalDurationSec) * 100),
        isDemoSpeed: this.dynamicDemoMultiplier > 1.0,
      });
    }
  }

  public scheduleSleepTimerRamp(rampSeconds: number): void {
    // Only ramp element volume smoothly on platforms where audio.volume is writable (Desktop/Android)
    if (this.dynamicScheduleActive || !this.mainAudioElement || !this._isPlaying) return;
    const stepMs = 1000;
    const totalSteps = Math.max(1, Math.floor((rampSeconds * 1000) / stepMs));
    let currentStep = 0;
    const startVol = this.mainAudioElement.volume;

    this.clearFadeTimer();
    this.fadeTimerId = window.setInterval(() => {
      currentStep++;
      if (!this.mainAudioElement || !this._isPlaying) {
        this.clearFadeTimer();
        return;
      }
      const nextVol = Math.max(0.0, startVol * (1 - currentStep / totalSteps));
      try {
        this.mainAudioElement.volume = nextVol;
      } catch (_) {}
      if (currentStep >= totalSteps) {
        this.clearFadeTimer();
      }
    }, stepMs);
  }

  public async fadeOutAndStop(fadeDuration: number = 1.5): Promise<void> {
    this.clearFadeTimer();
    this.stopDynamicSchedule();

    if (!this.mainAudioElement || !this._isPlaying) {
      this.stopImmediate();
      return;
    }

    // Check if audio.volume is actually writable (iOS Safari keeps audio.volume read-only = 1)
    let isVolumeWritable = false;
    try {
      const prev = this.mainAudioElement.volume;
      this.mainAudioElement.volume = 0.98;
      isVolumeWritable = Math.abs(this.mainAudioElement.volume - 0.98) < 0.01;
      this.mainAudioElement.volume = prev;
    } catch (_) {}

    if (!isVolumeWritable) {
      this.stopImmediate();
      return;
    }

    this._isFadingOut = true;
    const steps = 15;
    const intervalMs = Math.max(40, (fadeDuration * 1000) / steps);
    let step = 0;
    const startVol = this.mainAudioElement.volume;

    return new Promise((resolve) => {
      this.fadeResolveCallback = resolve;
      this.fadeTimerId = window.setInterval(() => {
        step++;
        if (!this.mainAudioElement) {
          this.stopImmediate();
          return;
        }
        try {
          this.mainAudioElement.volume = Math.max(0, startVol * (1 - step / steps));
        } catch (_) {}
        if (step >= steps) {
          this.stopImmediate();
        }
      }, intervalMs);
    });
  }

  public stopImmediate(): void {
    this.playGenerationId++;
    this.clearFadeTimer();
    if (this.sliderDebounceId !== null) {
      clearTimeout(this.sliderDebounceId);
      this.sliderDebounceId = null;
    }
    this.stopDynamicSchedule();

    if (this.mainAudioElement) {
      try {
        this.mainAudioElement.pause();
        this.mainAudioElement.currentTime = 0;
      } catch (_) {}
    }

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      navigator.mediaSession.playbackState = 'paused';
    }

    if (!this.alarmAudioElement || this.alarmAudioElement.paused) {
      this.configureAudioSession('auto');
    }

    this._isPlaying = false;
    this._isFadingOut = false;
  }

  /**
   * Pure Synthesized Circadian Alarm Tone rendered as native HTML5 WAV Blob
   */
  public playSynthesizedChime(_crescendoSeconds: number = 20): () => void {
    this.configureAudioSession('playback');
    this.ensureAudioElements();

    const blob = buildChimeWavBlob(0.8);
    const url = URL.createObjectURL(blob);
    const oldUrl = this.activeAlarmBlobUrl;
    this.activeAlarmBlobUrl = url;

    if (oldUrl) {
      try { URL.revokeObjectURL(oldUrl); } catch (_) {}
    }

    if (this.alarmAudioElement) {
      this.setElementSourceAndPlay(this.alarmAudioElement, url, true, 0);
    }

    this.updateMediaSession('早安喚醒鐘聲', 'Renight 晝夜節律鬧鐘');

    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      if (this.alarmAudioElement) {
        try {
          this.alarmAudioElement.pause();
          this.alarmAudioElement.currentTime = 0;
        } catch (_) {}
      }
      if (!this._isPlaying) {
        this.configureAudioSession('auto');
        if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
          navigator.mediaSession.playbackState = 'paused';
        }
      }
    };
  }
}
