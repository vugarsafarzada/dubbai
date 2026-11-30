import React from 'react';
import { CalculateMetadataFunction, Composition } from 'remotion';
import { DubbedVideo } from './DubbedVideo';
import { DubbedVideoProps, defaultProps, dubbedVideoSchema } from './schema';

// Dimensions, fps and duration always come from the props (filled by scripts/build-props.mjs via ffprobe).
const calculateMetadata: CalculateMetadataFunction<DubbedVideoProps> = ({ props }) => {
  const fps = props.fps;
  return {
    fps,
    width: props.width,
    height: props.height,
    durationInFrames: Math.max(1, Math.round(props.durationInSeconds * fps)),
    defaultCodec: 'h264',
    defaultOutName: 'dubbed',
  };
};

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="DubbedVideo"
      component={DubbedVideo}
      schema={dubbedVideoSchema}
      defaultProps={defaultProps}
      calculateMetadata={calculateMetadata}
      // Overridden by calculateMetadata; required by the Composition API.
      width={defaultProps.width}
      height={defaultProps.height}
      fps={defaultProps.fps}
      durationInFrames={Math.round(defaultProps.durationInSeconds * defaultProps.fps)}
    />
  );
};
