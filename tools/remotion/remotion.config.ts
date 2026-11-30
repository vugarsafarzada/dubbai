// Remotion CLI config for DubbAI. Render flags (codec, crf, props, public dir) are passed by scripts/render.mjs.
import { Config } from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setJpegQuality(95);
Config.setOverwriteOutput(false);
Config.setEntryPoint('src/index.ts');
