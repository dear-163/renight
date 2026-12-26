import { AudioEngineParams, NoiseType, WaveformType } from '../types';

function writeWavHeader(view: DataView, numChannels: number, sampleRate: number, numSamples: number): void {
  const byteRate = sampleRate * numChannels * 2;
  const blockAlign = numChannels * 2;
  const dataSize = numSamples * numChannels * 2;

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true);  // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // BitsPerSample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
}

const LUT_BITS = 12;
const LUT_SIZE = 1 << LUT_BITS; // 4096
const SIN_LUT = new Float32Array(LUT_SIZE);
for (let i = 0; i < LUT_SIZE; i++) {
  SIN_LUT[i] = Math.sin((i / LUT_SIZE) * Math.PI * 2);
}

function sampleWave(phase01: number, waveform: WaveformType): number {
  const p = phase01 - Math.floor(phase01);
  if (waveform === 'sine') {
    return SIN_LUT[((p * LUT_SIZE) | 0) & (LUT_SIZE - 1)];
  }
  // Triangle wave starting at 0, peak +1 at 0.25, trough -1 at 0.75
  if (p < 0.25) return 4 * p;
  if (p < 0.75) return 2 - 4 * p;
  return 4 * p - 4;
}

/**
 * Generates a valid multi-second silent PCM WAV Blob (8kHz mono)
 * used to synchronously unlock HTMLAudioElement inside iOS/Android tap gestures.
 */
export function buildSilentWavBlob(seconds: number = 2): Blob {
  const sampleRate = 8000;
  const numSamples = sampleRate * seconds;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  writeWavHeader(view, 1, sampleRate, numSamples);
  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Generates a 12-second seamless looping gentle harmonic wake-up chime WAV.
 * Pure synthesized Pythagorean C-major bell chord bursts every 4 seconds with crescendo.
 */
export function buildChimeWavBlob(volume: number = 0.75): Blob {
  const sampleRate = 16000;
  const durationSec = 12;
  const numSamples = sampleRate * durationSec;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  writeWavHeader(view, 1, sampleRate, numSamples);
  const pcm = new Int16Array(buffer, 44);

  const freqs = [261.63, 329.63, 392.00, 523.25, 659.25];
  const burstLen = sampleRate * 4;

  for (let i = 0; i < numSamples; i++) {
    const tTotal = i / sampleRate;
    const tBurst = (i % burstLen) / sampleRate;

    // Gentle 12s crescendo across first loop (starts soft at 0.25 -> 1.0)
    const overallEnv = Math.min(1.0, 0.25 + (tTotal / durationSec) * 0.75);
    // Bell envelope per 4s burst: fast 0.08s attack, smooth 3.8s exponential decay
    const attack = Math.min(1.0, tBurst / 0.08);
    const decay = Math.exp(-tBurst * 1.15);
    const tailFade = tBurst > 3.7 ? Math.max(0, (4.0 - tBurst) / 0.3) : 1.0;
    const env = attack * decay * tailFade;

    let mix = 0;
    for (let f = 0; f < freqs.length; f++) {
      const freq = freqs[f] * (1 + f * 0.002);
      const amp = 0.24 / (f + 1);
      mix += Math.sin(2 * Math.PI * freq * tBurst) * amp;
    }

    const s = mix * env * overallEnv * volume;
    const clamped = s > 1 ? 1 : s < -1 ? -1 : s;
    pcm[i] = (clamped * 32767) | 0;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Generates a 20-second seamless, phase-locked PCM WAV Blob for any static preset or custom tuning.
 * At 20.0s, every integer carrier (130-220 Hz) and 0.1-Hz beat step (0.5-7.0 Hz) completes
 * an exact integer number of cycles (even fLeft/fRight in binaural headphone mode!),
 * while noise tracks use a 0.3s equal-power crossfade at the boundary -> zero click!
 */
export function buildStaticSleepWavBlob(params: AudioEngineParams): Blob {
  const sampleRate = 16000;
  const durationSec = 20;
  const numSamples = sampleRate * durationSec;
  const numChannels = params.mode === 'headphone' ? 2 : 1;
  const buffer = new ArrayBuffer(44 + numSamples * numChannels * 2);
  const view = new DataView(buffer);
  writeWavHeader(view, numChannels, sampleRate, numSamples);
  const pcm = new Int16Array(buffer, 44);

  const safeCarrier = Math.max(130, Math.round(params.carrierFreq));
  const beatFreq = Math.round(params.beatFreq * 10) / 10;
  const modDepth = Math.min(0.7, Math.max(0.1, params.modulationDepth));
  const masterVol = Math.min(1.0, Math.max(0.01, params.masterVolume));
  const noiseVol = params.noiseType === 'off' ? 0 : params.noiseVolume * 0.65;

  // Pre-generate seamless crossfaded noise buffer if enabled
  const crossfadeSamples = Math.floor(sampleRate * 0.3);
  const noiseBufL = params.noiseType !== 'off' ? new Float32Array(numSamples) : null;
  const noiseBufR = params.noiseType !== 'off' && numChannels === 2 ? new Float32Array(numSamples) : null;

  const generateNoiseChannel = (out: Float32Array, seedInit: number, type: NoiseType) => {
    const raw = new Float32Array(numSamples + crossfadeSamples);
    const cutoff = type === 'brown' ? 380 : 550;
    const rc = 1 / (2 * Math.PI * cutoff);
    const dt = 1 / sampleRate;
    const alpha = dt / (rc + dt);

    let seed = seedInit;
    let lastBrown = 0;
    let lp = 0;
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;

    for (let i = 0; i < raw.length; i++) {
      seed = (seed * 1664525 + 1013904223) | 0;
      const white = seed * 4.656612873077393e-10; // [-1, 1]

      let sample = 0;
      if (type === 'brown') {
        lastBrown = (lastBrown + 0.025 * white) / 1.025;
        sample = lastBrown * 3.5;
      } else {
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        sample = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }

      lp = lp + alpha * (sample - lp);
      raw[i] = lp;
    }

    for (let i = 0; i < numSamples; i++) {
      if (i < crossfadeSamples) {
        const t = i / crossfadeSamples;
        const fadeIn = Math.sin(t * Math.PI * 0.5);
        const fadeOut = Math.cos(t * Math.PI * 0.5);
        out[i] = raw[i] * fadeIn + raw[numSamples + i] * fadeOut;
      } else {
        out[i] = raw[i];
      }
    }
  };

  if (noiseBufL) generateNoiseChannel(noiseBufL, 1234567, params.noiseType);
  if (noiseBufR) generateNoiseChannel(noiseBufR, 7654321, params.noiseType);

  if (numChannels === 1) {
    // Monaural Speaker Mode
    const dt = 1 / sampleRate;
    for (let i = 0; i < numSamples; i++) {
      const t = i * dt;
      const cVal = sampleWave(safeCarrier * t, params.waveform);
      const lVal = sampleWave(beatFreq * t, 'sine');
      const carrierOut = cVal * 0.55 * (1 + modDepth * lVal);
      const nVal = noiseBufL ? noiseBufL[i] * noiseVol : 0;
      const s = (carrierOut + nVal) * masterVol;
      const clamped = s > 1 ? 1 : s < -1 ? -1 : s;
      pcm[i] = (clamped * 32767) | 0;
    }
  } else {
    // Stereo Binaural Headphone Mode
    const fLeft = safeCarrier - beatFreq / 2;
    const fRight = safeCarrier + beatFreq / 2;
    const dt = 1 / sampleRate;
    for (let i = 0; i < numSamples; i++) {
      const t = i * dt;
      const leftOut = sampleWave(fLeft * t, params.waveform) * 0.45 + (noiseBufL ? noiseBufL[i] * noiseVol : 0);
      const rightOut = sampleWave(fRight * t, params.waveform) * 0.45 + (noiseBufR ? noiseBufR[i] * noiseVol : 0);

      const sL = leftOut * masterVol;
      const sR = rightOut * masterVol;
      pcm[i * 2] = ((sL > 1 ? 1 : sL < -1 ? -1 : sL) * 32767) | 0;
      pcm[i * 2 + 1] = ((sR > 1 ? 1 : sR < -1 ? -1 : sR) * 32767) | 0;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export interface DynamicWavSpec {
  carrierFreq: number;
  waveform: WaveformType;
  mode: 'speaker' | 'headphone';
  masterVolume: number;
  demoSpeed: boolean;
}

/**
 * Generates the entire 3-stage Dynamic Neuro-Scheduler PCM WAV ArrayBuffer.
 * Uses 8000 Hz for the real 45m session (or 16000 Hz for 45s demo).
 */
export function buildDynamicWavArrayBuffer(spec: DynamicWavSpec): ArrayBuffer {
  const sr = spec.demoSpeed ? 16000 : 8000;
  const totalSec = spec.demoSpeed ? 45 : 2700;
  const scale = spec.demoSpeed ? 1 / 60 : 1;
  const numSamples = sr * totalSec;
  const numChannels = spec.mode === 'headphone' ? 2 : 1;

  const buffer = new ArrayBuffer(44 + numSamples * numChannels * 2);
  const view = new DataView(buffer);
  writeWavHeader(view, numChannels, sr, numSamples);
  const pcm = new Int16Array(buffer, 44);

  const safeCarrier = Math.max(130, Math.round(spec.carrierFreq));
  const masterVol = Math.min(1.0, Math.max(0.01, spec.masterVolume));
  const two32OverSr = 4294967296 / sr;
  const carrierStep = ((safeCarrier * two32OverSr) >>> 0);

  const n1 = Math.floor(600 * scale * sr);
  const n2 = Math.floor(2400 * scale * sr);
  const fadeInSamples = Math.max(1, Math.floor((spec.demoSpeed ? 0.4 : 2.0) * sr));
  const invFadeIn = 1 / fadeInSamples;
  const invStage1 = 1 / Math.max(1, n1);
  const invStage2 = 1 / Math.max(1, n2 - n1);
  const invStage3 = 1 / Math.max(1, numSamples - n2);

  const dt = 1 / sr;
  const alpha = (2 * Math.PI * 380 * dt) / (1 + 2 * Math.PI * 380 * dt);
  const W = 4.656612873077393e-10 * 0.025;

  let cAcc = 0;
  let cAccL = 0;
  let cAccR = 0;
  let lAcc = 0;
  let lastBrownL = 0, lpL = 0, seedL = 1234567;
  let lastBrownR = 0, lpR = 0, seedR = 7654321;

  const isTri = spec.waveform === 'triangle';

  const evalCarrier = (acc: number): number => {
    if (!isTri) return SIN_LUT[acc >>> 20];
    const p = acc / 4294967296;
    if (p < 0.25) return 4 * p;
    if (p < 0.75) return 2 - 4 * p;
    return 4 * p - 4;
  };

  for (let i = 0; i < numSamples; i++) {
    let beat = 6.0;
    let modDepth = 0.35;
    let noiseVol = 0.40;
    let env = 1.0;

    if (i < n1) {
      const p = i * invStage1;
      beat = 6.0 - p * 2.0; // 6.0 -> 4.0 Hz
      if (i < fadeInSamples) env = i * invFadeIn;
    } else if (i < n2) {
      const p = (i - n1) * invStage2;
      beat = 4.0 - p * 3.2; // 4.0 -> 0.8 Hz
      modDepth = 0.35 - p * 0.10;
      noiseVol = 0.40 - p * 0.20;
    } else {
      const p = (i - n2) * invStage3;
      const m = 1 - p;
      beat = 0.8;
      modDepth = 0.25 * m;
      noiseVol = 0.20 * m;
      env = m * m * (1 - 0.1 * p);
    }

    const noiseGain = noiseVol * 0.65;
    const totalVol = masterVol * env * 32767;

    seedL = (seedL * 1664525 + 1013904223) | 0;
    lastBrownL = (lastBrownL + seedL * W) * 0.975609756;
    lpL += alpha * (lastBrownL * 3.5 - lpL);

    if (numChannels === 1) {
      cAcc = (cAcc + carrierStep) >>> 0;
      lAcc = (lAcc + ((beat * two32OverSr) >>> 0)) >>> 0;
      const carrierOut = evalCarrier(cAcc) * 0.55 * (1 + modDepth * SIN_LUT[lAcc >>> 20]);
      const s = (carrierOut + lpL * noiseGain) * totalVol;
      pcm[i] = s > 32767 ? 32767 : s < -32768 ? -32768 : s | 0;
    } else {
      const halfBeat = beat * 0.5;
      cAccL = (cAccL + (((safeCarrier - halfBeat) * two32OverSr) >>> 0)) >>> 0;
      cAccR = (cAccR + (((safeCarrier + halfBeat) * two32OverSr) >>> 0)) >>> 0;

      seedR = (seedR * 1664525 + 1013904223) | 0;
      lastBrownR = (lastBrownR + seedR * W) * 0.975609756;
      lpR += alpha * (lastBrownR * 3.5 - lpR);

      const sL = (evalCarrier(cAccL) * 0.45 + lpL * noiseGain) * totalVol;
      const sR = (evalCarrier(cAccR) * 0.45 + lpR * noiseGain) * totalVol;
      pcm[i * 2] = sL > 32767 ? 32767 : sL < -32768 ? -32768 : sL | 0;
      pcm[i * 2 + 1] = sR > 32767 ? 32767 : sR < -32768 ? -32768 : sR | 0;
    }
  }

  return buffer;
}

/**
 * Self-contained inline Web Worker source string so the 45-minute WAV buffer
 * builds silently in a background thread with zero UI blocking.
 */
const WORKER_SCRIPT = `
const LUT_SIZE = 4096;
const SIN_LUT = new Float32Array(LUT_SIZE);
for (let i = 0; i < LUT_SIZE; i++) SIN_LUT[i] = Math.sin((i / LUT_SIZE) * Math.PI * 2);

function writeWavHeader(view, numChannels, sampleRate, numSamples) {
  const byteRate = sampleRate * numChannels * 2;
  const blockAlign = numChannels * 2;
  const dataSize = numSamples * numChannels * 2;
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
}

self.onmessage = function(e) {
  const spec = e.data;
  const sr = spec.demoSpeed ? 16000 : 8000;
  const totalSec = spec.demoSpeed ? 45 : 2700;
  const scale = spec.demoSpeed ? 1 / 60 : 1;
  const numSamples = sr * totalSec;
  const numChannels = spec.mode === 'headphone' ? 2 : 1;

  const buffer = new ArrayBuffer(44 + numSamples * numChannels * 2);
  const view = new DataView(buffer);
  writeWavHeader(view, numChannels, sr, numSamples);
  const pcm = new Int16Array(buffer, 44);

  const safeCarrier = Math.max(130, Math.round(spec.carrierFreq));
  const masterVol = Math.min(1.0, Math.max(0.01, spec.masterVolume));
  const two32OverSr = 4294967296 / sr;
  const carrierStep = ((safeCarrier * two32OverSr) >>> 0);

  const n1 = Math.floor(600 * scale * sr);
  const n2 = Math.floor(2400 * scale * sr);
  const fadeInSamples = Math.max(1, Math.floor((spec.demoSpeed ? 0.4 : 2.0) * sr));
  const invFadeIn = 1 / fadeInSamples;
  const invStage1 = 1 / Math.max(1, n1);
  const invStage2 = 1 / Math.max(1, n2 - n1);
  const invStage3 = 1 / Math.max(1, numSamples - n2);

  const dt = 1 / sr;
  const alpha = (2 * Math.PI * 380 * dt) / (1 + 2 * Math.PI * 380 * dt);
  const W = 4.656612873077393e-10 * 0.025;

  let cAcc = 0, cAccL = 0, cAccR = 0, lAcc = 0;
  let lastBrownL = 0, lpL = 0, seedL = 1234567;
  let lastBrownR = 0, lpR = 0, seedR = 7654321;
  const isTri = spec.waveform === 'triangle';

  const evalCarrier = (acc) => {
    if (!isTri) return SIN_LUT[acc >>> 20];
    const p = acc / 4294967296;
    if (p < 0.25) return 4 * p;
    if (p < 0.75) return 2 - 4 * p;
    return 4 * p - 4;
  };

  for (let i = 0; i < numSamples; i++) {
    let beat = 6.0, modDepth = 0.35, noiseVol = 0.40, env = 1.0;
    if (i < n1) {
      const p = i * invStage1;
      beat = 6.0 - p * 2.0;
      if (i < fadeInSamples) env = i * invFadeIn;
    } else if (i < n2) {
      const p = (i - n1) * invStage2;
      beat = 4.0 - p * 3.2;
      modDepth = 0.35 - p * 0.10;
      noiseVol = 0.40 - p * 0.20;
    } else {
      const p = (i - n2) * invStage3;
      const m = 1 - p;
      beat = 0.8;
      modDepth = 0.25 * m;
      noiseVol = 0.20 * m;
      env = m * m * (1 - 0.1 * p);
    }

    const noiseGain = noiseVol * 0.65;
    const totalVol = masterVol * env * 32767;

    seedL = (seedL * 1664525 + 1013904223) | 0;
    lastBrownL = (lastBrownL + seedL * W) * 0.975609756;
    lpL += alpha * (lastBrownL * 3.5 - lpL);

    if (numChannels === 1) {
      cAcc = (cAcc + carrierStep) >>> 0;
      lAcc = (lAcc + ((beat * two32OverSr) >>> 0)) >>> 0;
      const carrierOut = evalCarrier(cAcc) * 0.55 * (1 + modDepth * SIN_LUT[lAcc >>> 20]);
      const s = (carrierOut + lpL * noiseGain) * totalVol;
      pcm[i] = s > 32767 ? 32767 : s < -32768 ? -32768 : s | 0;
    } else {
      const halfBeat = beat * 0.5;
      cAccL = (cAccL + (((safeCarrier - halfBeat) * two32OverSr) >>> 0)) >>> 0;
      cAccR = (cAccR + (((safeCarrier + halfBeat) * two32OverSr) >>> 0)) >>> 0;

      seedR = (seedR * 1664525 + 1013904223) | 0;
      lastBrownR = (lastBrownR + seedR * W) * 0.975609756;
      lpR += alpha * (lastBrownR * 3.5 - lpR);

      const sL = (evalCarrier(cAccL) * 0.45 + lpL * noiseGain) * totalVol;
      const sR = (evalCarrier(cAccR) * 0.45 + lpR * noiseGain) * totalVol;
      pcm[i * 2] = sL > 32767 ? 32767 : sL < -32768 ? -32768 : sL | 0;
      pcm[i * 2 + 1] = sR > 32767 ? 32767 : sR < -32768 ? -32768 : sR | 0;
    }
  }

  self.postMessage(buffer, [buffer]);
};
`;

export function buildDynamicWavBlobAsync(spec: DynamicWavSpec): Promise<Blob> {
  return new Promise((resolve) => {
    if (typeof Worker !== 'undefined') {
      try {
        const workerBlob = new Blob([WORKER_SCRIPT], { type: 'application/javascript' });
        const workerUrl = URL.createObjectURL(workerBlob);
        const worker = new Worker(workerUrl);

        worker.onmessage = (e: MessageEvent<ArrayBuffer>) => {
          worker.terminate();
          URL.revokeObjectURL(workerUrl);
          resolve(new Blob([e.data], { type: 'audio/wav' }));
        };

        worker.onerror = () => {
          worker.terminate();
          URL.revokeObjectURL(workerUrl);
          resolve(new Blob([buildDynamicWavArrayBuffer(spec)], { type: 'audio/wav' }));
        };

        worker.postMessage(spec);
        return;
      } catch (_) {}
    }
    resolve(new Blob([buildDynamicWavArrayBuffer(spec)], { type: 'audio/wav' }));
  });
}
