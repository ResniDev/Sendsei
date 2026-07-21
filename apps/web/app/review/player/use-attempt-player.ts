"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface AttemptPlayer {
  ref: React.RefObject<HTMLVideoElement | null>;
  timeMs: number;
  durationMs: number;
  playing: boolean;
  ready: boolean;
  /** width / height of the decoded video, for sizing the overlay to match. */
  aspect: number | null;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  seek: (ms: number) => void;
  rate: number;
  setRate: (rate: number) => void;
}

/** ~1 frame at 30fps. Below this, a state update can't change what's on screen. */
const MIN_STEP_MS = 33;

/**
 * Drive playback state off a <video> element.
 *
 * Uses requestAnimationFrame rather than the `timeupdate` event: browsers fire
 * `timeupdate` only ~4x/second, which makes a playhead and hold highlighting
 * visibly lag and stutter behind the picture. rAF runs only while playing, so
 * a paused review costs nothing.
 */
export function useAttemptPlayer(fallbackDurationMs: number): AttemptPlayer {
  const ref = useRef<HTMLVideoElement | null>(null);
  const frame = useRef<number | null>(null);
  const [timeMs, setTimeMs] = useState(0);
  const [durationMs, setDurationMs] = useState(fallbackDurationMs);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [aspect, setAspect] = useState<number | null>(null);
  const [rate, setRateState] = useState(1);

  // Keep the fallback in sync when no media is attached (sample-data path).
  useEffect(() => {
    if (!ready) setDurationMs(fallbackDurationMs);
  }, [fallbackDurationMs, ready]);

  const publish = useCallback((seconds: number) => {
    const next = Math.round(seconds * 1000);
    setTimeMs((current) => (Math.abs(next - current) >= MIN_STEP_MS ? next : current));
  }, []);

  useEffect(() => {
    if (!playing) return;
    const tick = () => {
      const video = ref.current;
      if (video) publish(video.currentTime);
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, [playing, publish]);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;

    const onMeta = () => {
      setReady(true);
      if (Number.isFinite(video.duration)) setDurationMs(Math.round(video.duration * 1000));
      if (video.videoWidth && video.videoHeight) {
        setAspect(video.videoWidth / video.videoHeight);
      }
      publish(video.currentTime);
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => {
      setPlaying(false);
      publish(video.currentTime);
    };
    const onSeeked = () => publish(video.currentTime);
    const onEnded = () => setPlaying(false);

    video.addEventListener("loadedmetadata", onMeta);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("ended", onEnded);
    if (video.readyState >= 1) onMeta();

    return () => {
      video.removeEventListener("loadedmetadata", onMeta);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("ended", onEnded);
    };
  }, [publish]);

  const play = useCallback(() => {
    const video = ref.current;
    // No media attached (sample fixture): still let the timeline scrub.
    if (!video || !video.currentSrc) return setPlaying(false);
    void video.play().catch(() => setPlaying(false));
  }, []);

  const pause = useCallback(() => {
    ref.current?.pause();
    setPlaying(false);
  }, []);

  const toggle = useCallback(() => {
    if (playing) pause();
    else play();
  }, [playing, play, pause]);

  const seek = useCallback((ms: number) => {
    const clamped = Math.max(0, ms);
    const video = ref.current;
    if (video && video.currentSrc) video.currentTime = clamped / 1000;
    setTimeMs(clamped);
  }, []);

  const setRate = useCallback((next: number) => {
    setRateState(next);
    if (ref.current) ref.current.playbackRate = next;
  }, []);

  return {
    ref, timeMs, durationMs, playing, ready, aspect,
    play, pause, toggle, seek, rate, setRate,
  };
}
