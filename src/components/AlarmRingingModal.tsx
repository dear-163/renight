import React from 'react';
import { Bell, Sun, AlarmClockOff } from 'lucide-react';

interface AlarmRingingModalProps {
  isOpen: boolean;
  targetTime: string;
  onDismiss: () => void;
  onSnooze: () => void;
}

export const AlarmRingingModal: React.FC<AlarmRingingModalProps> = ({
  isOpen,
  targetTime,
  onDismiss,
  onSnooze,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-5 bg-obsidian-950/95 backdrop-blur-2xl animate-fade-in">
      {/* Gentle sunrise amber ambient glow */}
      <div className="absolute inset-0 bg-gradient-to-b from-amber-500/15 via-indigo-950/20 to-black pointer-events-none" />

      <div className="relative w-full max-w-sm bg-obsidian-900 border border-amber-500/40 rounded-3xl p-6 text-center shadow-2xl shadow-amber-950/40">
        <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-gradient-to-tr from-amber-500 to-orange-400 flex items-center justify-center shadow-lg shadow-amber-500/40 animate-pulse">
          <Sun className="w-8 h-8 text-white" />
        </div>

        <p className="text-xs font-semibold tracking-widest uppercase text-amber-300/90 mb-1">
          晝夜節律溫柔喚醒
        </p>
        <div className="font-mono text-5xl font-light text-white tracking-tight mb-2">
          {targetTime}
        </div>
        <p className="text-xs text-slate-400 leading-relaxed mb-6">
          您的睡眠週期已進入最佳甦醒點，諧波鐘聲正在漸進喚醒您的大腦。
        </p>

        <div className="space-y-2.5">
          <button
            onClick={onDismiss}
            className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-obsidian-950 font-bold text-sm flex items-center justify-center gap-2 transition shadow-lg shadow-amber-500/25"
          >
            <AlarmClockOff className="w-4 h-4" />
            <span>早安，關閉鬧鐘</span>
          </button>

          <button
            onClick={onSnooze}
            className="w-full py-3 rounded-2xl bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 text-slate-300 font-medium text-xs flex items-center justify-center gap-2 transition"
          >
            <Bell className="w-3.5 h-3.5 text-amber-400" />
            <span>再小睡 5 分鐘 (Snooze)</span>
          </button>
        </div>
      </div>
    </div>
  );
};
