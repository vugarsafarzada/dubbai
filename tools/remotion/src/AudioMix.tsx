// Voiceover mix: ambient bed + ducked original vocals + dub clips at their start times.
import React, { useMemo } from 'react';
import { Sequence, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Audio } from '@remotion/media';
import type { DubbedVideoProps, DubClip } from './schema';

export const RAMP_SECONDS = 0.15;

export const dbToGain = (db: number): number => Math.pow(10, db / 20);

/** 0 = no dub playing, 1 = dub playing. Linear ramps of RAMP_SECONDS before start and after end. */
export const duckAmount = (t: number, clips: { start: number; end: number }[]): number => {
  let amount = 0;
  for (const c of clips) {
    let a = 0;
    if (t >= c.start && t <= c.end) a = 1;
    else if (t < c.start && t > c.start - RAMP_SECONDS) a = 1 - (c.start - t) / RAMP_SECONDS;
    else if (t > c.end && t < c.end + RAMP_SECONDS) a = 1 - (t - c.end) / RAMP_SECONDS;
    if (a > amount) amount = a;
    if (amount >= 1) break;
  }
  return amount;
};

/** Original vocals gain: gapDb between dub clips (laughs, sighs stay audible), duckDb under a dub clip. */
export const vocalsGain = (t: number, clips: DubClip[], duckDb: number, gapDb: number): number => {
  const d = duckAmount(t, clips);
  return dbToGain(gapDb + (duckDb - gapDb) * d);
};

const DubClipAudio: React.FC<{ clip: DubClip; fps: number }> = ({ clip, fps }) => {
  const from = Math.round(clip.start * fps);
  const durationInFrames = Math.max(1, Math.ceil((clip.end - clip.start) * fps) + 1);
  return (
    <Sequence from={from} durationInFrames={durationInFrames} layout="none" name={`dub ${clip.id}`}>
      <Audio src={staticFile(clip.src)} volume={dbToGain(clip.volumeDb)} name={`dub ${clip.id}`} />
    </Sequence>
  );
};

export const AudioMix: React.FC<{ audio: DubbedVideoProps['audio'] }> = ({ audio }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const clips = useMemo(() => [...audio.clips].sort((a, b) => a.start - b.start), [audio.clips]);
  // Numeric volume computed from the current frame (callback form is discouraged for @remotion/media).
  const vocalsVolume = vocalsGain(t, clips, audio.duckDb, audio.gapDb);

  return (
    <>
      {audio.ambientSrc ? (
        <Audio src={staticFile(audio.ambientSrc)} volume={dbToGain(audio.ambientDb)} name="ambient" />
      ) : null}
      {audio.originalVocalsSrc ? (
        <Audio src={staticFile(audio.originalVocalsSrc)} volume={vocalsVolume} name="original vocals (ducked)" />
      ) : null}
      {clips.map((clip) => (
        <DubClipAudio key={clip.id} clip={clip} fps={fps} />
      ))}
    </>
  );
};
