import React, { useState, useEffect } from 'react';
import { Moon, Play, Pause, X, Sun, Shield, Lock, Bell } from 'lucide-react';
import { AlarmConfig, DynamicScheduleInfo } from '../types';

interface NightstandOledViewProps {
  isOpen: boolean;
  onClose: () => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  beatFreq: number;
  remainingSeconds: number | null;
  dynamicInfo: DynamicScheduleInfo;
  wakeLockEnabled?: boolean;
  onToggleWakeLock?: () => void;
  alarmConfig?: AlarmConfig;
}

export const NightstandOledView: React.FC<NightstandOledViewProps> = ({
  isOpen,
  onClose,
  isPlaying,
  onTogglePlay,
  beatFreq,
  remainingSeconds,
  dynamicInfo,
  wakeLockEnabled = true,
  onToggleWakeLock,
  alarmConfig,
}) => {
  const [currentTime, setCurrentTime] = useState<string>('');
  const [luminanceMode, setLuminanceMode] = useState<'ultra-dim' | 'dim'>('ultra-dim');

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const h = now.getHours().toString().padStart(2, '0');
      const m = now.getMinutes().toString().padStart(2, '0');
      setCurrentTime(`${h}:${m}`);
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  if (!isOpen) return null;

  const formatTimer = (seconds: number | null) => {
    if (seconds === null) return '持續播放';
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}分 ${s.toString().padStart(2, '0')}秒`;
  };

  return (
    <div
      className="fixed inset-0 z-50 select-none bg-black"
      style={{ backgroundColor: '#000000' }}
    >
      {/* Inner dimming wrapper keeps background 100% opaque #000000 so main UI never bleeds through */}
      <div
        className={`w-full h-full flex flex-col justify-between p-5 sm:p-6 transition-opacity duration-700 ${
          luminanceMode === 'ultra-dim' ? 'opacity-70' : 'opacity-100'
        }`}
      >
        {/* Top Header Status */}
        <div className="flex items-center justify-between gap-2 text-slate-500 text-xs">
          <div className="flex items-center gap-1.5 min-w-0">
            <Moon className="w-3.5 h-3.5 text-amber-500/70 shrink-0" />
            <span className="tracking-wider uppercase font-mono text-[10px] text-amber-500/80 whitespace-nowrap truncate">
              床頭 OLED 護眼模式
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {onToggleWakeLock && (
              <button
                onClick={onToggleWakeLock}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-mono border transition whitespace-nowrap ${
                  wakeLockEnabled
                    ? 'border-amber-500/40 text-amber-400/90 bg-amber-950/20'
                    : 'border-slate-800 text-slate-500'
                }`}
                title="切換是否保持螢幕常亮（防止手機自動休眠鎖屏）"
              >
                <Shield className="w-3 h-3 shrink-0" />
                <span>{wakeLockEnabled ? '防休眠：開' : '自動鎖屏'}</span>
              </button>
            )}

            <button
              onClick={() => setLuminanceMode(luminanceMode === 'ultra-dim' ? 'dim' : 'ultra-dim')}
              className="p-1.5 rounded-full text-slate-500 hover:text-slate-300 transition"
              title="切換極暗 / 柔和微光"
            >
              <Sun className="w-4 h-4 text-amber-500/60" />
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-full text-slate-500 hover:text-slate-200 transition"
              title="退出床頭模式"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Central Ultra-Dim Clock & Sleep Entrainment */}
        <div className="flex flex-col items-center justify-center my-auto text-center space-y-4">
          <div className="font-mono text-6xl sm:text-8xl font-extralight tracking-tighter text-amber-500/75 select-none drop-shadow-[0_0_20px_rgba(245,158,11,0.18)]">
            {currentTime}
          </div>

          <div className="flex flex-col items-center gap-2 max-w-xs">
            <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-slate-900/70 border border-slate-800/80 text-slate-300 text-xs">
              <span className="w-2 h-2 rounded-full bg-indigo-500/80 animate-ping" />
              <span className="font-mono text-indigo-400">{beatFreq.toFixed(1)} Hz</span>
              <span>•</span>
              <span className="text-[11px] text-slate-300">
                {dynamicInfo.stage !== 'idle' ? dynamicInfo.stageName : '單聲道揚聲器外放'}
              </span>
            </div>

            <div className="flex items-center gap-3 text-[11px] text-slate-400 font-mono">
              <span>{remainingSeconds !== null ? `定時關閉：${formatTimer(remainingSeconds)}` : '持續播放'}</span>
              {alarmConfig?.enabled && (
                <span className="flex items-center gap-1 text-amber-400/90">
                  <Bell className="w-3 h-3" />
                  {alarmConfig.targetTime}
                </span>
              )}
            </div>
          </div>

          <div className="pt-3">
            <button
              onClick={onTogglePlay}
              className="p-4 rounded-full bg-slate-950 border border-slate-800 text-slate-400 hover:text-amber-400 hover:border-slate-700 transition shadow-inner"
            >
              {isPlaying ? <Pause className="w-6 h-6" /> : <Play className="w-6 h-6 translate-x-0.5" />}
            </button>
          </div>

          <div className="flex items-center justify-center gap-1 text-[11px] text-slate-500 max-w-xs leading-relaxed pt-2">
            <Lock className="w-3 h-3 text-slate-500 shrink-0" />
            <span>支援鎖定螢幕背景播放，按下電源鍵關閉螢幕仍持續引導</span>
          </div>
        </div>

        <div className="text-center text-[10px] text-slate-600 tracking-wider">
          點擊右上叉號返回主介面 • 具備結束前 5 分鐘平滑漸弱至靜音
        </div>
      </div>
    </div>
  );
};
