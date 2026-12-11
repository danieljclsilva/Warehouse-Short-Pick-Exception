"use client";

import { useCallback, useEffect, useRef, useState } from "react";

function chime(context: AudioContext) {
  const oscillator = context.createOscillator();
  const volume = context.createGain();
  const start = context.currentTime;
  oscillator.frequency.setValueAtTime(660, start);
  oscillator.frequency.setValueAtTime(880, start + 0.1);
  volume.gain.setValueAtTime(0, start);
  volume.gain.linearRampToValueAtTime(0.08, start + 0.01);
  volume.gain.exponentialRampToValueAtTime(0.001, start + 0.38);
  oscillator.connect(volume).connect(context.destination);
  oscillator.start(start);
  oscillator.stop(start + 0.4);
}

/** Browser audio needs a user gesture. Opt in separately for each open session. */
export function useAssignmentChime() {
  const context = useRef<AudioContext | null>(null);
  const latest = useRef<number | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [failed, setFailed] = useState(false);
  const stop = useCallback(() => {
    void context.current?.close().catch(() => {});
    context.current = null;
    setEnabled(false);
    setFailed(false);
  }, []);
  useEffect(() => () => { void context.current?.close().catch(() => {}); }, []);
  const toggle = async () => {
    if (context.current) return stop();
    try {
      const audio = new AudioContext();
      context.current = audio;
      await audio.resume();
      if (context.current !== audio) return;
      chime(audio);
      setFailed(false);
      setEnabled(true);
    } catch {
      stop();
      setFailed(true);
    }
  };
  const observe = useCallback((timestamp: string | null) => {
    const next = timestamp ? Date.parse(timestamp) : 0;
    if (!Number.isFinite(next)) return;
    const previous = latest.current;
    latest.current = Math.max(previous ?? 0, next);
    const audio = context.current;
    if (previous !== null && next > previous && audio && document.visibilityState === "visible") {
      try { chime(audio); } catch { setFailed(true); }
    }
  }, []);
  const reset = () => { stop(); latest.current = null; };
  return { enabled, failed, toggle, observe, reset };
}
