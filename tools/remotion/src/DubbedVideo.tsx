// Composition DubbedVideo: source video + (subtitles and/or burned-in blur) + (on-screen text translation) + (dub audio mix).
import React from 'react';
import { AbsoluteFill, staticFile } from 'remotion';
import { Video } from '@remotion/media';
import { AudioMix } from './AudioMix';
import { useStyleFont } from './fonts';
import { OnscreenTextLayer, useActiveOnscreen } from './OnscreenText';
import { BlurPatch, SubtitleLayer, useBurnedInBoxes } from './Subtitles';
import type { DubbedVideoProps, Region } from './schema';

export const DubbedVideo: React.FC<DubbedVideoProps> = (props) => {
  const { mode, videoSrc } = props;
  const showSubtitles = mode === 'subtitle' || mode === 'both';
  const dubAudio = mode === 'voiceover' || mode === 'both';
  const onscreen = props.onscreenText ?? [];
  const blurRegion = showSubtitles ? (props.blurRegion ?? props.coverRegion ?? null) : null;

  const fontFamily = useStyleFont(props.style, props.fontSrc);
  const burnedBoxes = useBurnedInBoxes(blurRegion, showSubtitles ? (props.blurTrack ?? null) : null);
  const activeOnscreen = useActiveOnscreen(onscreen);
  // One blurred copy of the video, masked by the union of old captions and on-screen text boxes.
  const blurBoxes: Region[] = [...burnedBoxes, ...activeOnscreen.map((i) => i.blurBox ?? i.box)];

  return (
    <AbsoluteFill style={{ backgroundColor: '#000000' }}>
      {videoSrc ? (
        // subtitle mode keeps the original soundtrack untouched; voiceover modes rebuild it in AudioMix.
        <Video src={staticFile(videoSrc)} muted={dubAudio} objectFit="contain" style={{ width: '100%', height: '100%' }} />
      ) : (
        <AbsoluteFill
          style={{ backgroundColor: '#403d39', color: '#ccc5b9', justifyContent: 'center', alignItems: 'center', fontSize: 40 }}
        >
          No videoSrc. Start the studio with --props progress/&lt;JOB_ID&gt;/render/props.json
        </AbsoluteFill>
      )}
      <BlurPatch regions={blurBoxes} videoSrc={videoSrc || null} blurPx={props.blurPx ?? 28} />
      {showSubtitles ? <SubtitleLayer cues={props.subtitles} style={props.style} blurRegion={blurRegion} anchor={props.subtitleAnchor ?? null} fontFamily={fontFamily} language={props.language} /> : null}
      {onscreen.length ? <OnscreenTextLayer items={onscreen} style={props.style} fontFamily={fontFamily} language={props.language} /> : null}
      {dubAudio ? <AudioMix audio={props.audio} /> : null}
    </AbsoluteFill>
  );
};
