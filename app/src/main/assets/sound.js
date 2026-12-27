/* Sonicod Scan Guard — loud alert sounds made with Web Audio (no audio files needed). */
(function (g) {
  'use strict';
  const SG = g.SG;
  if (!SG || SG.createAudio) return;

  /** v1.9.9: volume of the voices of the windows, chosen by the boss (0…300 %, stored « voixVol »).
      0 = silent, 100 = the voice at its top (clean), above = pushed louder: the deep rumble cut (it eats the room),
      then every syllable raised close to the top (soft, no crackle). */
  SG.VOIX_VOL = 200;
  SG.VOIX_MAX = 300;
  SG.voixLoud = function (buf, vol) {
    vol = Math.max(0, Math.min(SG.VOIX_MAX, Number(vol)));
    if (!isFinite(vol)) vol = SG.VOIX_VOL;
    const k = vol > 100 ? 1 + (vol - 100) / 10 : 0;
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      if (k) { // cut below ~180 Hz
        const a = Math.exp(-2 * Math.PI * 180 / (buf.sampleRate || 24000));
        let px = 0, py = 0;
        for (let i = 0; i < d.length; i++) { const y = a * (py + d[i] - px); px = d[i]; py = y; d[i] = y; }
      }
      let pk = 0; for (let i = 0; i < d.length; i++) { const x = Math.abs(d[i]); if (x > pk) pk = x; }
      if (!pk) continue;
      if (!k) { const g = (vol / 100) * 0.99 / pk; for (let i = 0; i < d.length; i++) d[i] *= g; continue; }
      const g = 1 / pk, th = Math.tanh(k);
      for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] * g * k) / th * 0.99;
    }
    return buf;
  };

  SG.createAudio = function () {
    let ctx = null;
    let out = null;
    let live = [];
    let errGain = 1; // v2.0.0: volume of the error / block sounds (Réglages « errVol », 0…300 %)

    function init() {
      if (ctx) return true;
      const AC = g.AudioContext || g.webkitAudioContext;
      if (!AC) return false;
      try {
        ctx = new AC();
        // Compressor keeps the alarms as loud as possible without clipping.
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -20;
        comp.knee.value = 6;
        comp.ratio.value = 10;
        comp.attack.value = 0.002;
        comp.release.value = 0.12;
        out = ctx.createGain();
        out.gain.value = errGain;
        out.connect(comp);
        comp.connect(ctx.destination);
        return true;
      } catch (e) {
        ctx = null;
        return false;
      }
    }

    function ready() {
      if (!init()) return false;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return true;
    }

    function stop() {
      for (const n of live) { try { n.stop(); } catch (e) { /* already stopped */ } }
      live = [];
    }

    function envelope(gain, t0, dur, vol) {
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
      gain.gain.setValueAtTime(vol, Math.max(t0 + 0.013, t0 + dur - 0.03));
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    }

    function tone(freq, t0, dur, type, vol) {
      const o = ctx.createOscillator();
      const gn = ctx.createGain();
      o.type = type || 'square';
      o.frequency.setValueAtTime(freq, t0);
      envelope(gn, t0, dur, vol || 0.6);
      o.connect(gn);
      gn.connect(out);
      o.start(t0);
      o.stop(t0 + dur + 0.02);
      live.push(o);
    }

    /** A soft bell / marimba note: sine + a few partials, quick attack, natural decay (sounds « pro », not « bip »). */
    function bell(freq, t0, dur, vol, partials) {
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.0001, t0);
      master.gain.exponentialRampToValueAtTime(vol, t0 + 0.008);
      master.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      master.connect(out);
      for (const [mult, amp] of (partials || [[1, 1], [2, 0.35], [3, 0.12]])) {
        const o = ctx.createOscillator();
        const gn = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(freq * mult, t0);
        gn.gain.value = amp;
        o.connect(gn);
        gn.connect(master);
        o.start(t0);
        o.stop(t0 + dur + 0.05);
        live.push(o);
      }
    }

    return {
      /** v1.9.9: a recorded voice (MP3 in base64) — the Arabic names of the windows when Windows has no Arabic voice. */
      playB64(b64, vol) {
        if (!b64 || !ready()) return false;
        try {
          const bin = atob(b64), u = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
          ctx.decodeAudioData(u.buffer.slice(0)).then((buf) => {
            const s = ctx.createBufferSource();
            s.buffer = SG.voixLoud(buf, vol == null ? SG.VOIX_VOL : vol);
            s.connect(ctx.destination); s.start(); // straight out: the compressor would bring it down
          }).catch(() => {});
          return true;
        } catch (e) { return false; }
      },
      /** Call during a user gesture (keydown/click) so later alarms are allowed to play. */
      prime() { return ready(); },
      get state() { return ctx ? ctx.state : 'none'; },
      stop,

      /** Scan error: two rounds of three falling square-wave beeps. */
      error() {
        if (!ready()) return false;
        stop();
        const t = ctx.currentTime + 0.03;
        const seq = [1568, 1175, 784];
        for (let r = 0; r < 2; r++) seq.forEach((f, i) => tone(f, t + r * 0.78 + i * 0.21, 0.18, 'square', 0.6));
        return true;
      },

      /** Commande double: "bip-bip … bip-bip", easy to tell apart from the error beeps. */
      double() {
        if (!ready()) return false;
        stop();
        const t = ctx.currentTime + 0.03;
        for (let r = 0; r < 3; r++) {
          tone(1320, t + r * 0.62, 0.12, 'square', 0.6);
          tone(1320, t + r * 0.62 + 0.18, 0.12, 'square', 0.6);
        }
        return true;
      },

      /** Police-style siren for `sec` seconds (block + each refused scan). */
      siren(sec) {
        if (!ready()) return false;
        stop();
        const d = Math.max(0.5, sec || 3);
        const t = ctx.currentTime + 0.03;
        const master = ctx.createGain();
        envelope(master, t, d, 0.75);
        master.connect(out);
        const lfo = ctx.createOscillator();
        const depth = ctx.createGain();
        lfo.type = 'triangle';
        lfo.frequency.setValueAtTime(2.3, t);
        depth.gain.setValueAtTime(480, t);
        lfo.connect(depth);
        const voices = [['sawtooth', 1080, 0.55], ['square', 1086, 0.35]];
        for (const [type, base, vol] of voices) {
          const o = ctx.createOscillator();
          const gn = ctx.createGain();
          o.type = type;
          o.frequency.setValueAtTime(base, t);
          depth.connect(o.frequency);
          gn.gain.value = vol;
          o.connect(gn);
          gn.connect(master);
          o.start(t);
          o.stop(t + d + 0.05);
          live.push(o);
        }
        lfo.start(t);
        lfo.stop(t + d + 0.05);
        live.push(lfo);
        return true;
      },

      /** v1.9.8: the « blocage » sound chosen in Réglages (SG.BLOCK_SOUNDS). long: when the block comes (else: a
       *  refused scan / the reminder, shorter). 'sirene' = the old « wi wi wi ». */
      block(name, long) {
        if (!ready()) return false;
        const t = ctx.currentTime + 0.03;
        const soft = (freq, t0, dur, vol, parts) => { // a smooth held note: slow attack, no click, gentle release
          const m = ctx.createGain();
          m.gain.setValueAtTime(0.0001, t0);
          m.gain.exponentialRampToValueAtTime(vol, t0 + 0.09);
          m.gain.setValueAtTime(vol, t0 + Math.max(0.1, dur - 0.28));
          m.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
          m.connect(out);
          for (const [mult, amp, type] of parts) {
            const o = ctx.createOscillator();
            const g2 = ctx.createGain();
            o.type = type || 'sine';
            o.frequency.setValueAtTime(freq * mult, t0);
            g2.gain.value = amp;
            o.connect(g2); g2.connect(m);
            o.start(t0); o.stop(t0 + dur + 0.05);
            live.push(o);
          }
        };
        const TOOT = [[1, 1, 'sine'], [2, 0.18, 'sine'], [0.5, 0.25, 'triangle']];
        switch (name) {
          case 'toot': stop(); soft(523.25, t, long ? 2.2 : 1.2, 0.6, TOOT); return true;
          case 'toot2': stop(); for (let i = 0; i < (long ? 3 : 2); i++) soft(493.88, t + i * 1.05, 0.8, 0.6, TOOT); return true;
          case 'gong': {
            stop();
            const g = [[1, 1], [2.76, 0.4], [5.4, 0.18], [8.93, 0.07]];
            bell(196, t, long ? 3.2 : 2.2, 0.8, g);
            if (long) bell(196, t + 1.6, 2.6, 0.55, g);
            return true;
          }
          case 'carillon': stop(); [880, 739.99, 587.33].forEach((f, i) => bell(f, t + i * 0.42, 1.3, 0.55)); return true;
          case 'buzzer': stop(); for (let i = 0; i < (long ? 3 : 2); i++) soft(174.61, t + i * 0.95, 0.7, 0.75, [[1, 1, 'triangle'], [2, 0.3, 'sine'], [3, 0.12, 'sine']]); return true;
          // v1.9.9 — stronger than the soft ones, gentler than the siren
          case 'tuut': { // long horn « TUUUUT » (warm, filtered), ×2 / ×1
            stop();
            for (let i = 0; i < (long ? 2 : 1); i++) {
              const t0 = t + i * 1.6;
              const f = ctx.createBiquadFilter();
              f.type = 'lowpass'; f.frequency.value = 1900; f.Q.value = 0.7;
              const m = ctx.createGain();
              m.gain.setValueAtTime(0.0001, t0);
              m.gain.exponentialRampToValueAtTime(0.8, t0 + 0.05);
              m.gain.setValueAtTime(0.8, t0 + 1.15);
              m.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.3);
              f.connect(m); m.connect(out);
              for (const [fr, type, v] of [[392, 'sawtooth', 0.5], [393.5, 'square', 0.3], [196, 'triangle', 0.5]]) {
                const o = ctx.createOscillator(); const g2 = ctx.createGain();
                o.type = type; o.frequency.setValueAtTime(fr, t0); g2.gain.value = v;
                o.connect(g2); g2.connect(f); o.start(t0); o.stop(t0 + 1.35); live.push(o);
              }
            }
            return true;
          }
          case 'bip3': stop(); for (let i = 0; i < (long ? 3 : 2); i++) soft(880, t + i * 0.75, 0.5, 0.75, [[1, 0.8, 'square'], [0.5, 0.4, 'triangle']]); return true;
          case 'klaxon': stop(); for (let i = 0; i < (long ? 3 : 2); i++) { tone(330, t + i * 0.55, 0.42, 'sawtooth', 0.7); tone(415, t + i * 0.55, 0.42, 'sawtooth', 0.45); } return true;
          case 'alarme': stop(); for (let i = 0; i < (long ? 4 : 2); i++) { soft(1046.5, t + i * 0.7, 0.32, 0.7, [[1, 0.7, 'square'], [2, 0.15, 'sine']]); soft(784, t + i * 0.7 + 0.33, 0.32, 0.7, [[1, 0.7, 'square'], [2, 0.15, 'sine']]); } return true;
          case 'sonnerie': { // old phone ring: fast trill, 2 rings
            stop();
            for (let r = 0; r < (long ? 2 : 1); r++) for (let i = 0; i < 16; i++) { const t0 = t + r * 1.5 + i * 0.05; tone(i % 2 ? 1250 : 1000, t0, 0.045, 'square', 0.5); }
            return true;
          }
          // v1.9.9 — strong ones (as strong as the siren, other kinds)
          case 'pinpon': { // fire engine « pin-pon » (two loud notes)
            stop();
            for (let i = 0; i < (long ? 5 : 2); i++) {
              tone(950, t + i * 1.0, 0.48, 'square', 0.8); tone(952, t + i * 1.0, 0.48, 'sawtooth', 0.45);
              tone(710, t + i * 1.0 + 0.5, 0.48, 'square', 0.8); tone(712, t + i * 1.0 + 0.5, 0.48, 'sawtooth', 0.45);
            }
            return true;
          }
          case 'yelp': { // fast police « yelp » (wiu-wiu-wiu very fast)
            stop();
            const d = long ? 4.5 : 2;
            const m = ctx.createGain(); envelope(m, t, d, 0.85); m.connect(out);
            const lfo = ctx.createOscillator(), depth = ctx.createGain();
            lfo.type = 'sawtooth'; lfo.frequency.setValueAtTime(6.5, t); depth.gain.setValueAtTime(550, t); lfo.connect(depth);
            for (const [type, base, vol] of [['square', 1150, 0.6], ['sawtooth', 1156, 0.4]]) {
              const o = ctx.createOscillator(), gn = ctx.createGain();
              o.type = type; o.frequency.setValueAtTime(base, t); depth.connect(o.frequency); gn.gain.value = vol;
              o.connect(gn); gn.connect(m); o.start(t); o.stop(t + d + 0.05); live.push(o);
            }
            lfo.start(t); lfo.stop(t + d + 0.05); live.push(lfo);
            return true;
          }
          case 'whoop': { // « WHOOOP » that rises, loud (submarine / evacuation alarm)
            stop();
            for (let i = 0; i < (long ? 4 : 2); i++) {
              const t0 = t + i * 1.1;
              const m = ctx.createGain();
              m.gain.setValueAtTime(0.0001, t0); m.gain.exponentialRampToValueAtTime(0.85, t0 + 0.04);
              m.gain.setValueAtTime(0.85, t0 + 0.85); m.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.95);
              m.connect(out);
              for (const [type, mul, vol] of [['sawtooth', 1, 0.6], ['square', 1.005, 0.4]]) {
                const o = ctx.createOscillator(), gn = ctx.createGain();
                o.type = type; o.frequency.setValueAtTime(380 * mul, t0); o.frequency.exponentialRampToValueAtTime(1500 * mul, t0 + 0.9);
                gn.gain.value = vol; o.connect(gn); gn.connect(m); o.start(t0); o.stop(t0 + 1.0); live.push(o);
              }
            }
            return true;
          }
          case 'klaxonfort': { // truck horn: 4 long loud blasts, low and harsh
            stop();
            for (let i = 0; i < (long ? 4 : 2); i++) {
              const t0 = t + i * 0.8;
              for (const [fr, type, v] of [[233, 'sawtooth', 0.75], [294, 'sawtooth', 0.6], [235, 'square', 0.35]]) tone(fr, t0, 0.62, type, v);
            }
            return true;
          }
          case 'bipsforts': { // very fast loud beeps (alarm clock), 3 bursts
            stop();
            for (let r = 0; r < (long ? 3 : 2); r++) for (let i = 0; i < 4; i++) tone(2100, t + r * 0.9 + i * 0.13, 0.09, 'square', 0.85);
            return true;
          }
          default: return this.siren(long ? 5 : 2.2);
        }
      },

      /** Short hi-lo reminder while the scanner stays blocked (or the chosen « blocage » sound, short). */
      reminder(name) {
        if (name && name !== 'sirene') return this.block(name, false);
        if (!ready()) return false;
        stop();
        const t = ctx.currentTime + 0.03;
        for (let r = 0; r < 2; r++) {
          tone(960, t + r * 0.7, 0.32, 'square', 0.55);
          tone(770, t + r * 0.7 + 0.35, 0.32, 'square', 0.55);
        }
        return true;
      },

      /** « Erreur livreur » sound, chosen in Paramètres (SG.MIS_SOUNDS). */
      mis(name) {
        if (!ready()) return false;
        const t = ctx.currentTime + 0.03;
        switch (name) {
          case 'erreur': return this.error();
          case 'annonce': { // airport announcement chime: 4 notes up, then down (×1), clear and calm
            stop();
            const n = [523.25, 659.25, 783.99, 1046.5];
            n.forEach((f, i) => bell(f, t + i * 0.32, 1.4, 0.55));
            [1046.5, 783.99, 659.25].forEach((f, i) => bell(f, t + 1.6 + i * 0.32, 1.4, 0.5));
            return true;
          }
          case 'pro': { // modern app alert: two quick marimba notes ×3
            stop();
            const m = [[1, 1], [4, 0.25], [9.9, 0.05]];
            for (let r = 0; r < 3; r++) { bell(880, t + r * 0.7, 0.5, 0.65, m); bell(1318.5, t + r * 0.7 + 0.14, 0.6, 0.65, m); }
            return true;
          }
          case 'critique': { // « critical alert » style: bright triad pulses, urgent but clean
            stop();
            for (let r = 0; r < 4; r++) {
              const t0 = t + r * 0.55;
              bell(1174.66, t0, 0.42, 0.45);
              bell(1479.98, t0, 0.42, 0.35);
              bell(1760, t0 + 0.12, 0.42, 0.45);
            }
            return true;
          }
          case 'sirene': return this.siren(3);
          case 'alarme': // fast hi-lo alarm, 2.4 s
            stop();
            for (let i = 0; i < 8; i++) { tone(1400, t + i * 0.3, 0.14, 'square', 0.6); tone(1000, t + i * 0.3 + 0.15, 0.14, 'square', 0.6); }
            return true;
          case 'klaxon': // three long low honks
            stop();
            for (let i = 0; i < 3; i++) { tone(330, t + i * 0.55, 0.42, 'sawtooth', 0.7); tone(415, t + i * 0.55, 0.42, 'sawtooth', 0.45); }
            return true;
          case 'cloche': // ding-dong ×3
            stop();
            for (let i = 0; i < 3; i++) { tone(1046, t + i * 0.9, 0.38, 'sine', 0.7); tone(784, t + i * 0.9 + 0.4, 0.45, 'sine', 0.7); }
            return true;
          case 'urgence': { // rising « whoop » ×3
            stop();
            for (let i = 0; i < 3; i++) {
              const o = ctx.createOscillator();
              const gn = ctx.createGain();
              const t0 = t + i * 0.75;
              o.type = 'sawtooth';
              o.frequency.setValueAtTime(400, t0);
              o.frequency.exponentialRampToValueAtTime(1600, t0 + 0.6);
              envelope(gn, t0, 0.62, 0.6);
              o.connect(gn);
              gn.connect(out);
              o.start(t0);
              o.stop(t0 + 0.65);
              live.push(o);
            }
            return true;
          }
          case 'bips': // 12 quick beeps
            stop();
            for (let i = 0; i < 12; i++) tone(2000, t + i * 0.16, 0.08, 'square', 0.55);
            return true;
          default: return this.error();
        }
      },

      /** v2.0.0: the volume of the error / block sounds, 0…300 % (above 100 % the compressor keeps it from clipping). */
      setErrVol(v) {
        const n = Number(v);
        errGain = Number.isFinite(n) ? Math.max(0, Math.min(300, n)) / 100 : 1;
        try { if (out) out.gain.setTargetAtTime(errGain, ctx.currentTime, 0.01); } catch (e) { /* ignore */ }
      },

      /** v1.9.9: « Tit » — every colis that went in (green). Short, high and clear so it is heard in a noisy agence;
       *  never stops the other sounds; vol 0…300 % (above 100 %: louder by saturation). kind: douchette | caisse | aigu | ding. */
      tit(vol, kind) {
        if (!ready()) return false;
        vol = Math.max(0, Math.min(300, Number(vol)));
        if (!isFinite(vol)) vol = 150;
        if (!vol) return true;
        const t0 = ctx.currentTime + 0.005;
        const g = ctx.createGain();
        let node = g;
        if (vol > 100) { // louder than « normal »: soft saturation (more power, no harsh clipping)
          const ws = ctx.createWaveShaper(), k = 1 + (vol - 100) / 25, n = 2048, c = new Float32Array(n), th = Math.tanh(k);
          for (let i = 0; i < n; i++) { const x = i * 2 / (n - 1) - 1; c[i] = Math.tanh(x * k) / th; }
          ws.curve = c;
          g.connect(ws); node = ws;
        }
        node.connect(ctx.destination); // straight out, like the voices (the compressor would bring it down)
        const lvl = Math.min(vol, 100) / 100;
        const beep = (f, at, dur, type, v) => {
          const o = ctx.createOscillator(), e = ctx.createGain();
          o.type = type; o.frequency.setValueAtTime(f, at);
          e.gain.setValueAtTime(0.0001, at);
          e.gain.exponentialRampToValueAtTime(v * lvl, at + 0.004);
          e.gain.setValueAtTime(v * lvl, at + dur - 0.012);
          e.gain.exponentialRampToValueAtTime(0.0001, at + dur);
          o.connect(e); e.connect(g); o.start(at); o.stop(at + dur + 0.02);
        };
        const ring = (f, at, dur, v) => { // a clear bell: sharp start (8 ms), then rings down; a little octave for presence
          for (const [m, a] of [[1, 1], [2, 0.12]]) {
            const o = ctx.createOscillator(), e = ctx.createGain();
            o.type = 'sine'; o.frequency.setValueAtTime(f * m, at);
            e.gain.setValueAtTime(0.0001, at);
            e.gain.linearRampToValueAtTime(v * a * lvl, at + 0.008);
            e.gain.setTargetAtTime(0.0001, at + 0.008, dur / 4.0);
            o.connect(e); e.connect(g); o.start(at); o.stop(at + dur + 0.3);
          }
        };
        // v2.0.2: the chime of the agence video, re-made closer (A6 + C7 together, D7 after, long soft ring) + 3 variations
        const note = (f, at, a, tau, att, sh, oc, inh) => {
          const part = (fr, amp, tt) => {
            if (!amp) return;
            const o = ctx.createOscillator(), e = ctx.createGain();
            o.type = 'sine'; o.frequency.setValueAtTime(fr, at);
            e.gain.setValueAtTime(0.0001, at);
            e.gain.linearRampToValueAtTime(amp * 0.85 * lvl, at + att);
            e.gain.setTargetAtTime(0.0001, at + att, tt);
            o.connect(e); e.connect(g); o.start(at); o.stop(at + att + tt * 7);
          };
          part(f, a * (sh ? 0.6 : 1), tau);
          if (sh) part(f + sh, a * 0.4, tau);       // a slow shimmer, like the real chime
          part(f * 2, a * (oc || 0), tau * 0.35);    // a little octave: presence
          part(f * 2.76, a * (inh || 0), tau * 0.2); // glass
        };
        const tick = (at) => { const o = ctx.createOscillator(), e = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(4200, at); e.gain.setValueAtTime(0.35 * lvl, at); e.gain.setTargetAtTime(0.0001, at, 0.003); o.connect(e); e.connect(g); o.start(at); o.stop(at + 0.03); };
        const A = 1754, C = 2088, D = 2347;
        if (kind === 'video') { note(A, t0, 0.55, 0.85, 0.05, 1.2); note(C, t0, 0.2, 0.75, 0.05, 0.9); note(D, t0 + 0.15, 0.55, 0.85, 0.08, 1.0); }
        else if (kind === 'clair') { tick(t0); note(A, t0, 0.55, 0.38, 0.008, 1.6, 0.12); note(C, t0, 0.2, 0.34, 0.008, 1.2, 0.08); note(D, t0 + 0.12, 0.6, 0.38, 0.008, 1.4, 0.12); }
        else if (kind === 'cristal') { note(A, t0, 0.5, 0.42, 0.006, 1.6, 0.1, 0.18); note(C, t0, 0.18, 0.38, 0.006, 1.2, 0.05, 0.1); note(D, t0 + 0.12, 0.55, 0.42, 0.006, 1.4, 0.1, 0.18); }
        else if (kind === 'rapide') { tick(t0); note(A, t0, 0.6, 0.2, 0.006, 1.6, 0.1); note(C, t0, 0.2, 0.18, 0.006, 0, 0.05); note(D, t0 + 0.07, 0.6, 0.2, 0.006, 1.4, 0.1); }
        else if (kind === 'sonicod' || !kind) { // the chime of the agence video only (the douchette beeps by itself): A6, C7, D7
          ring(1754, t0, 0.65, 0.56); ring(2088, t0 + 0.09, 0.65, 0.46); ring(2347, t0 + 0.18, 0.65, 0.56);
        } else if (kind === 'douchette' || kind === 'douchette1') { // the douchette's own beep (from the agence video): 2 700 Hz, 110 ms
          beep(2700, t0, 0.11, 'sine', 0.75); beep(5400, t0, 0.11, 'sine', 0.12); beep(8100, t0, 0.11, 'sine', 0.16);
          if (kind !== 'douchette1') { // + the chime that follows it in the agence video (Sonicod's « ok »): A6, C7, D7 ringing
            const t1 = t0 + 0.14;
            ring(1754, t1, 0.65, 0.56); ring(2088, t1 + 0.09, 0.65, 0.46); ring(2347, t1 + 0.18, 0.65, 0.56);
          }
        } else if (kind === 'aigu') { beep(3200, t0, 0.07, 'square', 0.55); beep(1600, t0, 0.07, 'sine', 0.35); }
        else if (kind === 'ding') { beep(1760, t0, 0.16, 'sine', 0.9); beep(3520, t0, 0.09, 'sine', 0.3); }
        else { beep(2400, t0, 0.075, 'square', 0.5); beep(1200, t0, 0.075, 'sine', 0.4); } // « caisse » (supermarket scanner)
        return true;
      },

      /** Friendly chime when the scanner is unlocked. */
      ok() {
        if (!ready()) return false;
        stop();
        const t = ctx.currentTime + 0.03;
        tone(880, t, 0.14, 'sine', 0.5);
        tone(1320, t + 0.15, 0.22, 'sine', 0.5);
        return true;
      }
    };
  };

  /** The sounds the « Erreur livreur » screen can play (Paramètres). */
  SG.MIS_SOUNDS = [
    ['annonce', 'Annonce (carillon d’aéroport) — pro'],
    ['pro', 'Alerte moderne (marimba) — pro'],
    ['critique', 'Alerte critique (claire et urgente) — pro'],
    ['alarme', 'Alarme rapide (aigu / grave)'],
    ['sirene', 'Sirène de police (3 s)'],
    ['urgence', 'Urgence (son qui monte ×3)'],
    ['klaxon', 'Klaxon (3 coups graves)'],
    ['cloche', 'Cloche ding-dong ×3'],
    ['bips', 'Bips rapides ×12'],
    ['erreur', 'Bips d’erreur (le même son que les erreurs)']
  ];

  /** The sounds of the « blocage » (3 erreurs) screen (Réglages « blockSound »). */
  SG.BLOCK_SOUNDS = [
    ['sirene', 'Sirène « wi wi wi » (fort)'],
    ['toot', 'Toooot — une note longue et douce'],
    ['toot2', 'Toot… toot… toot — notes douces'],
    ['gong', 'Gong grave — calme'],
    ['carillon', 'Carillon doux — 3 notes'],
    ['buzzer', 'Buzzer grave — doux'],
    ['tuut', 'TUUUT — klaxon long (moyen)'],
    ['bip3', 'Bip… bip… bip — longs (moyen)'],
    ['klaxon', 'Klaxon ×3 (moyen-fort)'],
    ['alarme', 'Alarme aigu / grave (moyen-fort)'],
    ['sonnerie', 'Sonnerie de téléphone (moyen)'],
    ['pinpon', 'Pin-pon pompiers (fort)'],
    ['yelp', 'Police rapide « wiu-wiu » (fort)'],
    ['whoop', 'Whoop qui monte ×4 (fort)'],
    ['klaxonfort', 'Klaxon de camion ×4 (fort)'],
    ['bipsforts', 'Bips très rapides (fort)']
  ];

  /** French text-to-speech (best effort; silently does nothing if unavailable). */
  SG.say = function (text) {
    try {
      const sp = g.speechSynthesis;
      if (!sp || !g.SpeechSynthesisUtterance) return;
      sp.cancel();
      const ar = /[\u0600-\u06FF]/.test(String(text || '')); // v1.9.9: Arabic names in an Arabic voice
      const u = new g.SpeechSynthesisUtterance(ar && SG.arSpeak ? SG.arSpeak(text) : text);
      u.lang = ar ? 'ar' : 'fr-FR';
      u.rate = ar ? 0.95 : 1;
      u.volume = 1;
      const vs = sp.getVoices() || [];
      const v = ar ? (vs.find((x) => /^ar[-_]MA/i.test(x.lang)) || vs.find((x) => /^ar(-|_|$)/i.test(x.lang))) : vs.find((x) => /^fr(-|_|$)/i.test(x.lang));
      if (v) u.voice = v;
      sp.speak(u);
    } catch (e) { /* ignore */ }
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
