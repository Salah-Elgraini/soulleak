// Hears the music for the ink: how loud each pitch range is right now, and the moment a beat lands.
window.createListener = function createListener(analyser, bands) {
  'use strict';
  const ctx = analyser.context, bins = new Float32Array(analyser.frequencyBinCount), hz = ctx.sampleRate / analyser.fftSize;
  analyser.smoothingTimeConstant = 0; // smoothing would smear every beat
  // Loudest bin of a range, in decibels. The byte version of this data tops out on loud songs and shows no beats at all.
  const loud = (from, to) => {
    let m = -120;
    for (let i = Math.max(1, Math.floor(from / hz)); i <= Math.ceil(to / hz) && i < bins.length; i++) m = Math.max(m, bins[i]);
    return Math.max(-120, m);
  };
  const edge = (k) => 45 * Math.pow(9000 / 45, k / bands);
  const peak = new Float32Array(bands).fill(-70), usual = new Float32Array(bands).fill(-90);

  // Beats are read from the last few milliseconds of sound itself, because the pitch data above answers too late.
  // A beat is a rise that stands out from how that part of the song usually moves.
  function onset(filters, seconds, gap, least, ratio) {
    const ear = ctx.createAnalyser();
    ear.fftSize = 2048;
    filters.reduce((from, [type, f]) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; from.connect(b); return b; }, analyser).connect(ear);
    const wave = new Float32Array(ear.fftSize), first = wave.length - Math.round(ctx.sampleRate * seconds);
    let slow = 0, usualRise = 0, before = 0, since = 1, armed = true;
    return (dt) => {
      ear.getFloatTimeDomainData(wave);
      let sum = 0;
      for (let i = first; i < wave.length; i++) sum += wave[i] * wave[i];
      const e = Math.sqrt(sum / (wave.length - first)), rise = slow > 1e-5 ? (e - slow) / slow : 0;
      since += dt;
      const hit = armed && since > gap && e > 0.012 && e > before && rise > Math.max(least, usualRise * ratio);
      before = e;
      slow += (e - slow) * Math.min(1, dt * (e > slow ? 7 : 12));
      usualRise += (Math.max(0, rise) - usualRise) * Math.min(1, dt * 1.2);
      if (rise < least * 0.5) armed = true;
      if (!hit) return 0;
      since = 0; armed = false;
      return Math.min(1, 0.4 + rise * 0.5);
    };
  }
  const kick = onset([['lowpass', 150], ['lowpass', 150]], 0.02, 0.16, 0.25, 1.5);
  const snare = onset([['highpass', 2000]], 0.01, 0.14, 0.9, 1.8);
  const waiting = [];
  let now = { levels: new Float32Array(bands), kick: 0, snare: 0 };

  return function listen(dt) {
    analyser.getFloatFrequencyData(bins);
    const levels = new Float32Array(bands);
    for (let k = 0; k < bands; k++) {
      const db = loud(edge(k), edge(k + 1));
      peak[k] = Math.max(db, peak[k] - dt * 3, -70); // each range is judged against its own recent loudest
      const full = Math.max(0, 1 - (peak[k] - db) / 26), punch = Math.max(0, Math.min(1, (db - usual[k]) / 10));
      usual[k] += (db - usual[k]) * Math.min(1, dt * 5);
      levels[k] = db < -78 ? 0 : Math.min(1, 0.55 * full * full + 0.6 * punch);
    }
    // Speakers play a little after this is measured, Bluetooth a lot after. Hold the picture back by the same time.
    waiting.push({ at: ctx.currentTime + Math.min(0.4, ctx.outputLatency || 0), levels, kick: kick(dt), snare: snare(dt) });
    let hitK = 0, hitS = 0;
    while (waiting.length && waiting[0].at <= ctx.currentTime + 0.004) { now = waiting.shift(); hitK = Math.max(hitK, now.kick); hitS = Math.max(hitS, now.snare); }
    return { levels: now.levels, kick: hitK, snare: hitS };
  };
};
