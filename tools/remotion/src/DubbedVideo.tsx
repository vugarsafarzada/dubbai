// Composition DubbedVideo: source video + (subtitles and/or burned-in blur) + (dub audio mix).
import React from 'react';
import { AbsoluteFill, staticFile } from 'remotion';
import { Video } from '@remotion/media';
import { AudioMix } from './AudioMix';
import { SubtitleLayer } from './Subtitles';
import type { DubbedVideoProps } from './schema';

export const DubbedVideo: React.FC<DubbedVideoProps> = (props) => {
  const { mode, videoSrc } = props;
  const showSubtitles = mode === 'subtitle' || mode === 'both';
  const dubAudio = mode === 'voiceover' || mode === 'both';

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
      {showSubtitles ? <SubtitleLayer cues={props.subtitles} style={props.style} blurRegion={props.blurRegion ?? props.coverRegion ?? null} videoSrc={videoSrc} blurTrack={props.blurTrack ?? null} blurPx={props.blurPx ?? 28} fontSrc={props.fontSrc} language={props.language} /> : null}
      {dubAudio ? <AudioMix audio={props.audio} /> : null}
    </AbsoluteFill>
  );
};
