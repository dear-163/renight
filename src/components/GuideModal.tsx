import React, { useState } from 'react';
import { X, HelpCircle, Share2, Check, Smartphone, Volume2, ShieldAlert, Moon } from 'lucide-react';

interface GuideModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const GuideModal: React.FC<GuideModalProps> = ({ isOpen, onClose }) => {
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const shareUrl = typeof window !== 'undefined' ? window.location.origin + window.location.pathname : 'https://dear-163.github.io/renight/';
  const shareText = `推薦你一個我朋友做的免費助眠 App「Renight 晝夜音療」🌙\n不用戴耳機、直接放床頭就能用手機喇叭聽！有 45 分鐘入眠腦波排程 + 90 分鐘起床週期計算：\n${shareUrl}\n（用 Safari / Chrome 打開後點「加入主畫面」，就能像原生 App 一樣離線使用）`;

  const handleCopyShare = async () => {
    try {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch (_) {
      // Fallback copy
      const el = document.createElement('textarea');
      el.value = shareText;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xl animate-fade-in">
      <div className="relative w-full max-w-md max-h-[85vh] overflow-y-auto bg-obsidian-900 border border-indigo-500/30 rounded-3xl p-5 sm:p-6 shadow-2xl shadow-indigo-950/60">
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-indigo-600/30 text-indigo-300">
              <HelpCircle className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white tracking-wide">使用指南 & 分享給朋友</h2>
              <p className="text-[11px] text-slate-400">Renight 晝夜音療 PWA 完整說明</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full bg-slate-800/80 text-slate-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content Blocks */}
        <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
          {/* 1. How Speaker Mode works */}
          <div className="p-3.5 rounded-2xl bg-obsidian-850 border border-slate-800 space-y-1">
            <div className="flex items-center gap-1.5 font-semibold text-indigo-300">
              <Volume2 className="w-3.5 h-3.5" />
              <span>1. 為什麼免戴耳機也能有效果？</span>
            </div>
            <p className="text-[11px] text-slate-400">
              傳統雙耳搏動必須佩戴耳機。Renight 預設採用「單聲道振幅調製 (Monaural LFO)」技術，將載波固定於手機揚聲器最溫潤清晰的 130–180 Hz 頻段，直接在臥室空氣中形成緩慢的腦波律動，平放床頭即可安心入眠。
            </p>
          </div>

          {/* 2. Install as Standalone App */}
          <div className="p-3.5 rounded-2xl bg-obsidian-850 border border-slate-800 space-y-1">
            <div className="flex items-center gap-1.5 font-semibold text-purple-300">
              <Smartphone className="w-3.5 h-3.5" />
              <span>2. 如何變成桌面獨立 App（支援離線）</span>
            </div>
            <p className="text-[11px] text-slate-400">
              • <strong className="text-slate-200">iPhone (Safari)</strong>：點擊底部「分享」圖示 ➔「加入主畫面」。<br />
              • <strong className="text-slate-200">Android (Chrome)</strong>：點擊右上角選單 ➔「安裝應用程式」或「加到主螢幕」。<br />
              加入後支援全螢幕介面，且關螢幕可繼續於背景播放。
            </p>
          </div>

          {/* 3. OLED & Alarm Tip */}
          <div className="p-3.5 rounded-2xl bg-obsidian-850 border border-slate-800 space-y-1">
            <div className="flex items-center gap-1.5 font-semibold text-amber-300">
              <Moon className="w-3.5 h-3.5" />
              <span>3. 床頭極暗時鐘與網頁鬧鐘提示</span>
            </div>
            <p className="text-[11px] text-slate-400">
              點擊右上角月亮可進入純黑低藍光「OLED 護眼時鐘」。若要使用網頁內建的溫柔喚醒鬧鐘，因手機作業系統省電限制，建議插上電源並保持在 OLED 模式（或同步設定手機原生鬧鐘作為雙重保險）。
            </p>
          </div>

          {/* 4. Safety Disclaimer */}
          <div className="p-3 rounded-2xl bg-obsidian-950 border border-slate-800/70 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            <p className="text-[10px] text-slate-500 leading-relaxed">
              <strong>健康與使用聲明：</strong>本應用程式為聲學助眠與放鬆輔助工具，非醫療器材或臨床治療手段。駕駛或操作機械時請勿使用；若您有嚴重慢性失眠或光敏/聲敏性癲癇病史，使用前請先諮詢專業醫師。
            </p>
          </div>
        </div>

        {/* Share Button */}
        <div className="mt-4 pt-3 border-t border-slate-800">
          <button
            onClick={handleCopyShare}
            className={`w-full py-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition shadow-lg ${
              copied
                ? 'bg-emerald-600 text-white shadow-emerald-600/30'
                : 'bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white shadow-indigo-600/30'
            }`}
          >
            {copied ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
            <span>{copied ? '已複製邀請文案與網址！快傳給朋友吧' : '一鍵複製分享連結給朋友'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
