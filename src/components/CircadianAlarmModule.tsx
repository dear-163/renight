import React, { useState, useEffect, useMemo } from 'react';
import { Bell, Clock, Sparkles, BellOff, Info } from 'lucide-react';
import { AlarmConfig, WakeSlot } from '../types';

interface CircadianAlarmModuleProps {
  alarmConfig: AlarmConfig;
  onSelectSchedule: (timeStr: string, selectedCycle: number | null, enabled?: boolean) => void;
  onToggleAlarm: () => void;
  onTestChime: () => void;
  isAlarmTesting: boolean;
}

export const CircadianAlarmModule: React.FC<CircadianAlarmModuleProps> = ({
  alarmConfig,
  onSelectSchedule,
  onToggleAlarm,
  onTestChime,
  isAlarmTesting,
}) => {
  const [currentTime, setCurrentTime] = useState<Date>(new Date());

  // Update clock every 30 seconds
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);

  // Compute 90-minute circadian wake slots based on current time + 14 min latency
  const wakeSlots: WakeSlot[] = useMemo(() => {
    const latencyMinutes = 14;
    const baseDate = new Date(currentTime.getTime() + latencyMinutes * 60 * 1000);

    const cyclesData = [
      { cycles: 3, hours: 4.5, label: '4.5 小時', tag: '短暫急救', isOptimal: false },
      { cycles: 4, hours: 6.0, label: '6.0 小時', tag: '日常維護', isOptimal: false },
      { cycles: 5, hours: 7.5, label: '7.5 小時', tag: '身心黃金平衡點', isOptimal: true },
      { cycles: 6, hours: 9.0, label: '9.0 小時', tag: '深層體力重建', isOptimal: false },
    ];

    return cyclesData.map((c) => {
      const wakeDate = new Date(baseDate.getTime() + c.hours * 60 * 60 * 1000);
      return {
        cycles: c.cycles,
        durationMinutes: c.hours * 60,
        wakeTime: wakeDate,
        label: c.label,
        tag: c.tag,
        isOptimal: c.isOptimal,
      };
    });
  }, [currentTime]);

  const formatHoursMinutes = (date: Date) => {
    const hours = date.getHours().toString().padStart(2, '0');
    const mins = date.getMinutes().toString().padStart(2, '0');
    return `${hours}:${mins}`;
  };

  const handleSelectSlot = (slot: WakeSlot) => {
    const timeStr = formatHoursMinutes(slot.wakeTime);
    onSelectSchedule(timeStr, slot.cycles, true);
  };

  return (
    <div className="w-full bg-obsidian-850/90 border border-slate-800 rounded-3xl p-4 sm:p-5 mb-6 shadow-xl backdrop-blur-md">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-indigo-500/20 text-indigo-400 shrink-0">
            <Clock className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-white tracking-wide leading-snug">
              90分鐘生理節律 & 智能鬧鐘
            </h3>
            <p className="text-[11px] text-slate-400">
              計算 REM/NREM 週期交界（已含 14 分鐘入睡潛伏期）
            </p>
          </div>
        </div>

        {/* Alarm On/Off Toggle */}
        <button
          onClick={onToggleAlarm}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition border whitespace-nowrap shrink-0 ${
            alarmConfig.enabled
              ? 'bg-indigo-600 border-indigo-400 text-white shadow-md shadow-indigo-600/40'
              : 'bg-obsidian-950 border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          {alarmConfig.enabled ? <Bell className="w-3.5 h-3.5 shrink-0" /> : <BellOff className="w-3.5 h-3.5 shrink-0" />}
          <span>{alarmConfig.enabled ? '鬧鐘已啟用' : '已關閉'}</span>
        </button>
      </div>

      {/* Suggested 90-Minute Circadian Wake Slots */}
      <div className="my-3">
        <div className="text-[11px] font-medium text-slate-400 mb-2 flex items-center justify-between">
          <span>若現在就寢，建議以下時間起床：</span>
          <span className="text-[10px] text-indigo-400 font-mono">含14分鐘入睡時間</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {wakeSlots.map((slot) => {
            const isSelected = alarmConfig.selectedCycle === slot.cycles && alarmConfig.enabled;
            return (
              <button
                key={slot.cycles}
                onClick={() => handleSelectSlot(slot)}
                className={`p-3 rounded-2xl border text-left transition-all ${
                  isSelected
                    ? 'bg-gradient-to-b from-indigo-950 to-obsidian-850 border-indigo-500 text-white shadow-lg shadow-indigo-950/50 ring-1 ring-indigo-500'
                    : 'bg-obsidian-950 border-slate-800 hover:border-slate-700 text-slate-300'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-sm font-bold font-mono text-white">
                    {formatHoursMinutes(slot.wakeTime)}
                  </span>
                  {slot.isOptimal && (
                    <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                      ★ 最佳
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-medium text-slate-300">
                  {slot.cycles} 週期 ({slot.label})
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5 truncate">{slot.tag}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Alarm Banner & Custom Time Input & Sound Test */}
      <div className="mt-3 p-3 rounded-2xl bg-obsidian-950 border border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-indigo-950/60 text-indigo-300 border border-indigo-900/60">
            <Bell className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs text-slate-400">已排定喚醒時間 (可點擊自訂)</div>
            <div className="flex items-center gap-2 mt-0.5">
              <input
                type="time"
                value={alarmConfig.targetTime}
                onChange={(e) => {
                  if (e.target.value) {
                    onSelectSchedule(e.target.value, null, true);
                  }
                }}
                aria-label="自訂起床鬧鐘時間"
                className="bg-obsidian-900 border border-slate-700/80 rounded-lg px-2 py-0.5 text-base font-bold font-mono text-white focus:outline-none focus:border-indigo-500"
              />
              {alarmConfig.enabled && (
                <span className="text-[10px] font-normal px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                  純合成溫柔鐘聲
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Chime preview button */}
        <div className="flex items-center gap-2">
          <button
            onClick={onTestChime}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 transition border ${
              isAlarmTesting
                ? 'bg-amber-500/20 border-amber-500/40 text-amber-300 animate-pulse'
                : 'bg-obsidian-850 hover:bg-obsidian-800 border-slate-700 text-slate-300'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{isAlarmTesting ? '停止試聽' : '試聽喚醒鐘聲'}</span>
          </button>
        </div>
      </div>

      {/* Honest PWA background alarm note */}
      <div className="mt-2.5 flex items-start gap-2 px-2 text-[10px] text-slate-500 leading-relaxed">
        <Info className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
        <span>
          手機系統提醒：網頁鬧鐘須保持 App 開啟（建議插上電源並進入右上角「床頭 OLED 時鐘」畫面防休眠）；若會徹底滑掉關閉瀏覽器，請同時開啟手機系統內建鬧鐘雙重保障。
        </span>
      </div>
    </div>
  );
};
