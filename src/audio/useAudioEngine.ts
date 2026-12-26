import { useState, useEffect, useRef, useCallback } from 'react';
import { AudioEngine } from './AudioEngine';
import { AlarmConfig, AudioEngineParams, AudioMode, DynamicScheduleInfo, SoundPreset } from '../types';
import { DEFAULT_PRESET } from './presets';

const STORAGE_KEY_PREFS = 'renight_audio_prefs_v1';
const STORAGE_KEY_ALARM = 'renight_circadian_alarm_v1';

const INITIAL_PARAMS: AudioEngineParams = {
  carrierFreq: DEFAULT_PRESET.carrierFreq,
  beatFreq: DEFAULT_PRESET.beatFreq,
  mode: 'speaker',
  waveform: DEFAULT_PRESET.waveform,
  modulationDepth: DEFAULT_PRESET.modulationDepth,
  noiseType: DEFAULT_PRESET.noiseType,
  noiseVolume: DEFAULT_PRESET.noiseVolume,
  masterVolume: 0.75,
  isNightstandMode: true,
};

function computeNextTimestampForHHMM(timeStr: string): number {
  const [hStr, mStr] = timeStr.split(':');
  const h = parseInt(hStr || '7', 10);
  const m = parseInt(mStr || '30', 10);
  const now = new Date();
  const target = new Date(now);
  target.setHours(h, m, 0, 0);
  if (target.getTime() <= now.getTime() + 5000) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime();
}

export function useAudioEngine() {
  const [params, setParams] = useState<AudioEngineParams>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_PREFS);
      if (saved) return { ...INITIAL_PARAMS, ...JSON.parse(saved) };
    } catch (_) {}
    return INITIAL_PARAMS;
  });

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isFadingOut, setIsFadingOut] = useState<boolean>(false);
  const [activePresetId, setActivePresetId] = useState<string>(DEFAULT_PRESET.id);
  const activePresetIdRef = useRef<string>(DEFAULT_PRESET.id);

  // Sleep Timer (minutes: 0 = infinite, 15, 30, 45, 60, 90)
  const [timerMinutes, setTimerMinutes] = useState<number>(45);
  const [remainingTimerSeconds, setRemainingTimerSeconds] = useState<number | null>(45 * 60);
  const timerEndTimestampRef = useRef<number | null>(null);

  // Screen Wake Lock State
  const [wakeLockEnabled, setWakeLockEnabled] = useState<boolean>(true);
  const [isWakeLockActive, setIsWakeLockActive] = useState<boolean>(false);
  const wakeLockSentinelRef = useRef<WakeLockSentinel | null>(null);

  // Circadian Alarm State (persisted across tabs & reloads)
  const [alarmConfig, setAlarmConfig] = useState<AlarmConfig>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_ALARM);
      if (saved) {
        const parsed = JSON.parse(saved) as AlarmConfig;
        if (parsed.enabled && parsed.targetTimestamp && parsed.targetTimestamp <= Date.now()) {
          return { ...parsed, enabled: false, targetTimestamp: null };
        }
        return parsed;
      }
    } catch (_) {}
    return {
      enabled: false,
      targetTime: '07:30',
      targetTimestamp: null,
      selectedCycle: 5,
    };
  });
  const [isAlarmRinging, setIsAlarmRinging] = useState<boolean>(false);

  // Dynamic Entrainment Scheduler State (45m 3-stage)
  const [dynamicInfo, setDynamicInfo] = useState<DynamicScheduleInfo>({
    enabled: true,
    stage: 'idle',
    stageName: '動態神經律動已就緒',
    stageDescription: '專利級45分鐘入眠：Theta 降溫 (6→4 Hz)、Delta 深度慢波 (0.8 Hz) 與平滑靜音退出。',
    elapsedSeconds: 0,
    totalDurationSeconds: 45 * 60,
    currentBeatFreq: 6.0,
    currentModDepth: 0.35,
    currentNoiseVolume: 0.40,
    progressPercent: 0,
    isDemoSpeed: false,
  });

  const engineRef = useRef<AudioEngine | null>(null);
  const timerIntervalRef = useRef<number | null>(null);
  const alarmIntervalRef = useRef<number | null>(null);
  const stopAlarmChimeFnRef = useRef<(() => void) | null>(null);
  const activeAlarmRingingStopRef = useRef<(() => void) | null>(null);
  const isAlarmTestingRef = useRef<boolean>(false);
  const playbackOpIdRef = useRef<number>(0);
  const [isAlarmTesting, setIsAlarmTesting] = useState<boolean>(false);

  if (!engineRef.current) {
    engineRef.current = new AudioEngine(params);
  }

  // Silently pre-bake the 45-min WAV track in a background Web Worker after initial paint
  useEffect(() => {
    const timer = window.setTimeout(() => {
      engineRef.current?.prewarmDynamicTrack();
    }, 300);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_PREFS, JSON.stringify(params));
    } catch (_) {}
  }, [params]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_ALARM, JSON.stringify(alarmConfig));
    } catch (_) {}
  }, [alarmConfig]);

  // Screen Wake Lock Acquisition & Release
  const acquireWakeLock = useCallback(async () => {
    if (!wakeLockEnabled || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    try {
      if (wakeLockSentinelRef.current && !wakeLockSentinelRef.current.released) {
        return;
      }
      const sentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinelRef.current = sentinel;
      setIsWakeLockActive(true);
      sentinel.addEventListener('release', () => {
        setIsWakeLockActive(false);
        wakeLockSentinelRef.current = null;
      });
    } catch (_) {}
  }, [wakeLockEnabled]);

  const releaseWakeLock = useCallback(async () => {
    if (wakeLockSentinelRef.current) {
      try {
        await wakeLockSentinelRef.current.release();
      } catch (_) {}
      wakeLockSentinelRef.current = null;
    }
    setIsWakeLockActive(false);
  }, []);

  useEffect(() => {
    if ((isPlaying || alarmConfig.enabled) && wakeLockEnabled) {
      acquireWakeLock();
    } else {
      releaseWakeLock();
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        if ((isPlaying || alarmConfig.enabled) && wakeLockEnabled) {
          acquireWakeLock();
        }
        if (isPlaying && timerEndTimestampRef.current) {
          const diffSeconds = Math.max(0, Math.round((timerEndTimestampRef.current - Date.now()) / 1000));
          setRemainingTimerSeconds(diffSeconds);
          if (diffSeconds <= 0 && engineRef.current) {
            engineRef.current.stopImmediate();
            setIsPlaying(false);
            timerEndTimestampRef.current = null;
          }
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isPlaying, alarmConfig.enabled, wakeLockEnabled, acquireWakeLock, releaseWakeLock]);

  // Wall-Clock Based Sleep Timer Countdown
  useEffect(() => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }

    if (isPlaying && timerMinutes > 0) {
      if (!timerEndTimestampRef.current) {
        timerEndTimestampRef.current = Date.now() + (remainingTimerSeconds ?? timerMinutes * 60) * 1000;
      }

      timerIntervalRef.current = window.setInterval(() => {
        if (!timerEndTimestampRef.current) return;
        const now = Date.now();
        const diffSeconds = Math.max(0, Math.round((timerEndTimestampRef.current - now) / 1000));
        setRemainingTimerSeconds(diffSeconds);

        if (diffSeconds <= 0) {
          if (engineRef.current) {
            engineRef.current.fadeOutAndStop(1.5);
          }
          setIsPlaying(false);
          timerEndTimestampRef.current = null;
          if (timerIntervalRef.current) {
            clearInterval(timerIntervalRef.current);
            timerIntervalRef.current = null;
          }
        } else if (diffSeconds === 300 && engineRef.current) {
          engineRef.current.scheduleSleepTimerRamp(300);
        }
      }, 1000);
    } else if (!isPlaying) {
      timerEndTimestampRef.current = null;
    }

    return () => {
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
      }
    };
  }, [isPlaying, timerMinutes]);

  // Real Circadian Alarm Watcher (Wall-clock polling every second)
  useEffect(() => {
    if (alarmIntervalRef.current) {
      clearInterval(alarmIntervalRef.current);
      alarmIntervalRef.current = null;
    }

    if (alarmConfig.enabled && alarmConfig.targetTimestamp && !isAlarmRinging) {
      alarmIntervalRef.current = window.setInterval(() => {
        if (!alarmConfig.targetTimestamp) return;
        if (Date.now() >= alarmConfig.targetTimestamp) {
          if (stopAlarmChimeFnRef.current) {
            stopAlarmChimeFnRef.current();
            stopAlarmChimeFnRef.current = null;
            isAlarmTestingRef.current = false;
            setIsAlarmTesting(false);
          }
          if (engineRef.current) {
            engineRef.current.stopImmediate();
            setIsPlaying(false);
            setIsFadingOut(false);
            timerEndTimestampRef.current = null;
            activeAlarmRingingStopRef.current = engineRef.current.playSynthesizedChime(25);
          }
          setIsAlarmRinging(true);
        }
      }, 1000);
    }

    return () => {
      if (alarmIntervalRef.current) {
        clearInterval(alarmIntervalRef.current);
      }
    };
  }, [alarmConfig.enabled, alarmConfig.targetTimestamp, isAlarmRinging]);

  const dismissAlarm = useCallback(() => {
    if (activeAlarmRingingStopRef.current) {
      activeAlarmRingingStopRef.current();
      activeAlarmRingingStopRef.current = null;
    }
    setIsAlarmRinging(false);
    setAlarmConfig((prev) => ({
      ...prev,
      enabled: false,
      targetTimestamp: null,
    }));
  }, []);

  const snoozeAlarm = useCallback((minutes: number = 5) => {
    if (activeAlarmRingingStopRef.current) {
      activeAlarmRingingStopRef.current();
      activeAlarmRingingStopRef.current = null;
    }
    const nextTs = Date.now() + minutes * 60 * 1000;
    const d = new Date(nextTs);
    const nextStr = `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
    setIsAlarmRinging(false);
    setAlarmConfig({
      enabled: true,
      targetTime: nextStr,
      targetTimestamp: nextTs,
      selectedCycle: null,
    });
  }, []);

  const setAlarmSchedule = useCallback((timeStr: string, selectedCycle: number | null = null, enabled: boolean = true) => {
    if (enabled) {
      engineRef.current?.unlockAlarmSync();
    }
    setAlarmConfig({
      enabled,
      targetTime: timeStr,
      targetTimestamp: enabled ? computeNextTimestampForHHMM(timeStr) : null,
      selectedCycle,
    });
  }, []);

  const toggleAlarmEnabled = useCallback(() => {
    setAlarmConfig((prev) => {
      const nextEnabled = !prev.enabled;
      if (nextEnabled) {
        engineRef.current?.unlockAlarmSync();
      }
      return {
        ...prev,
        enabled: nextEnabled,
        targetTimestamp: nextEnabled ? computeNextTimestampForHHMM(prev.targetTime) : null,
      };
    });
  }, []);

  const updateParamValues = useCallback((newParams: Partial<AudioEngineParams>) => {
    if (
      engineRef.current?.isDynamicScheduleActive &&
      (newParams.beatFreq !== undefined || newParams.modulationDepth !== undefined || newParams.noiseVolume !== undefined || newParams.noiseType !== undefined)
    ) {
      engineRef.current.stopDynamicSchedule();
      setDynamicInfo((prev) => ({ ...prev, enabled: false, stage: 'idle' }));
    }

    setParams((prev) => {
      const updated = { ...prev, ...newParams };
      if (engineRef.current) {
        engineRef.current.updateParams(updated);
      }
      return updated;
    });
  }, []);

  const startPlayback = useCallback(async (forceMode?: 'dynamic' | 'static', isDemo: boolean = false) => {
    if (!engineRef.current) return;
    const opId = ++playbackOpIdRef.current;

    const shouldUseDynamic =
      forceMode === 'dynamic'
        ? true
        : forceMode === 'static'
        ? false
        : activePresetIdRef.current === 'dynamic-45m-scheduler';

    if (shouldUseDynamic) {
      const totalSec = isDemo ? 45 : 45 * 60;
      setTimerMinutes(45);
      setRemainingTimerSeconds(totalSec);
      timerEndTimestampRef.current = Date.now() + totalSec * 1000;
      setIsPlaying(true);
      setIsFadingOut(false);

      await engineRef.current.startDynamicSchedule(
        isDemo,
        (info) => {
          if (opId !== playbackOpIdRef.current) return;
          setDynamicInfo(info);
          setParams((prev) => ({
            ...prev,
            beatFreq: info.currentBeatFreq,
            modulationDepth: info.currentModDepth,
            noiseVolume: info.currentNoiseVolume,
          }));
        },
        () => {
          if (opId !== playbackOpIdRef.current) return;
          setIsPlaying(false);
          setDynamicInfo((prev) => ({ ...prev, stage: 'completed' }));
        }
      );
    } else {
      engineRef.current.stopDynamicSchedule();
      await engineRef.current.start(2.0);
      if (opId !== playbackOpIdRef.current) return;
      if (timerMinutes > 0) {
        const totalSec = timerMinutes * 60;
        setRemainingTimerSeconds(totalSec);
        timerEndTimestampRef.current = Date.now() + totalSec * 1000;
      }
      setIsPlaying(true);
      setIsFadingOut(false);
    }
  }, [timerMinutes]);

  const stopPlayback = useCallback(async (immediate: boolean = false) => {
    if (!engineRef.current) return;
    const opId = ++playbackOpIdRef.current;
    timerEndTimestampRef.current = null;
    if (immediate) {
      engineRef.current.stopImmediate();
      setIsPlaying(false);
      setIsFadingOut(false);
    } else {
      setIsFadingOut(true);
      await engineRef.current.fadeOutAndStop(1.5);
      if (opId !== playbackOpIdRef.current) return;
      setIsPlaying(false);
      setIsFadingOut(false);
    }
    setDynamicInfo((prev) => ({ ...prev, stage: 'idle' }));
  }, []);

  const togglePlayback = useCallback(() => {
    if (isPlaying && !isFadingOut) {
      stopPlayback(false);
    } else {
      const mode = activePresetIdRef.current === 'dynamic-45m-scheduler' ? 'dynamic' : 'static';
      startPlayback(mode, dynamicInfo.isDemoSpeed);
    }
  }, [isPlaying, isFadingOut, dynamicInfo.isDemoSpeed, startPlayback, stopPlayback]);

  // Connect lock-screen MediaSession Play & Pause directly
  useEffect(() => {
    if (engineRef.current) {
      engineRef.current.setupMediaSessionHandlers(
        () => {
          if (!engineRef.current?.isPlaying) {
            const mode = activePresetIdRef.current === 'dynamic-45m-scheduler' ? 'dynamic' : 'static';
            startPlayback(mode, dynamicInfo.isDemoSpeed);
          }
        },
        () => {
          if (engineRef.current?.isPlaying) {
            stopPlayback(false);
          }
        }
      );
    }
  }, [startPlayback, stopPlayback, dynamicInfo.isDemoSpeed]);

  const applyPreset = useCallback((preset: SoundPreset) => {
    activePresetIdRef.current = preset.id;
    setActivePresetId(preset.id);

    if (!preset.isDynamicSchedule && engineRef.current?.isDynamicScheduleActive) {
      engineRef.current.stopDynamicSchedule();
    }

    const newSettings: Partial<AudioEngineParams> = {
      carrierFreq: preset.carrierFreq,
      beatFreq: preset.beatFreq,
      waveform: preset.waveform,
      modulationDepth: preset.modulationDepth,
      noiseType: preset.noiseType,
      noiseVolume: preset.noiseVolume,
    };

    setParams((prev) => {
      const updated = { ...prev, ...newSettings };
      if (engineRef.current) {
        engineRef.current.updateParams(updated);
      }
      return updated;
    });

    if (preset.isDynamicSchedule) {
      setTimerMinutes(45);
      setRemainingTimerSeconds(45 * 60);
      timerEndTimestampRef.current = Date.now() + 45 * 60 * 1000;
      setDynamicInfo((prev) => ({
        ...prev,
        enabled: true,
        stage: 'idle',
        stageName: '階段一：思緒降溫已就緒 (45分鐘)',
        currentBeatFreq: 6.0,
      }));
      if (isPlaying) {
        startPlayback('dynamic', dynamicInfo.isDemoSpeed);
      }
    } else {
      setDynamicInfo((prev) => ({ ...prev, enabled: false, stage: 'idle' }));
    }
  }, [isPlaying, dynamicInfo.isDemoSpeed, startPlayback]);

  const setTimerPreset = useCallback((minutes: number) => {
    setTimerMinutes(minutes);
    if (minutes > 0) {
      const totalSec = minutes * 60;
      setRemainingTimerSeconds(totalSec);
      timerEndTimestampRef.current = Date.now() + totalSec * 1000;
    } else {
      setRemainingTimerSeconds(null);
      timerEndTimestampRef.current = null;
    }
  }, []);

  const toggleSpeakerMode = useCallback((mode: AudioMode) => {
    updateParamValues({
      mode,
      carrierFreq: mode === 'speaker' ? Math.max(130, params.carrierFreq) : params.carrierFreq
    });
  }, [params.carrierFreq, updateParamValues]);

  const testAlarmChime = useCallback(() => {
    if (!engineRef.current) return;
    if (isAlarmTestingRef.current) {
      if (stopAlarmChimeFnRef.current) {
        stopAlarmChimeFnRef.current();
        stopAlarmChimeFnRef.current = null;
      }
      isAlarmTestingRef.current = false;
      setIsAlarmTesting(false);
    } else {
      engineRef.current.unlockAlarmSync();
      stopAlarmChimeFnRef.current = engineRef.current.playSynthesizedChime(15);
      isAlarmTestingRef.current = true;
      setIsAlarmTesting(true);
    }
  }, []);

  const stopAlarmChime = useCallback(() => {
    if (stopAlarmChimeFnRef.current) {
      stopAlarmChimeFnRef.current();
      stopAlarmChimeFnRef.current = null;
    }
    isAlarmTestingRef.current = false;
    setIsAlarmTesting(false);
  }, []);

  return {
    params,
    isPlaying,
    isFadingOut,
    activePresetId,
    timerMinutes,
    remainingTimerSeconds,
    dynamicInfo,
    isAlarmTesting,
    alarmConfig,
    isAlarmRinging,
    wakeLockEnabled,
    isWakeLockActive,
    toggleWakeLock: () => setWakeLockEnabled((prev) => !prev),
    updateParamValues,
    togglePlayback,
    startPlayback,
    stopPlayback,
    applyPreset,
    setTimerPreset,
    toggleSpeakerMode,
    testAlarmChime,
    stopAlarmChime,
    setAlarmSchedule,
    toggleAlarmEnabled,
    dismissAlarm,
    snoozeAlarm,
    setDynamicDemoSpeed: (isDemo: boolean) => {
      setDynamicInfo((prev) => ({ ...prev, isDemoSpeed: isDemo }));
    }
  };
}
