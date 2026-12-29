import { generateErodedTerrain } from './erosionCore';

export interface TerrainWorkerRequest {
  res: number;
  droplets: number;
  seed: number;
}

export type TerrainWorkerMessage =
  | { type: 'progress'; fraction: number; label: string }
  | {
      type: 'done';
      res: number;
      coreSize: number;
      heights: Float32Array;
      flow: Float32Array;
      sediment: Float32Array;
      ao: Float32Array;
      packedRgba: Float32Array;
    };

self.onmessage = (event: MessageEvent<TerrainWorkerRequest>) => {
  const { res, droplets, seed } = event.data;
  const result = generateErodedTerrain(res, droplets, seed, (fraction, label) => {
    const msg: TerrainWorkerMessage = { type: 'progress', fraction, label };
    self.postMessage(msg);
  });

  const doneMsg: TerrainWorkerMessage = {
    type: 'done',
    res: result.res,
    coreSize: result.coreSize,
    heights: result.heights,
    flow: result.flow,
    sediment: result.sediment,
    ao: result.ao,
    packedRgba: result.packedRgba,
  };

  self.postMessage(doneMsg, {
    transfer: [
      result.heights.buffer,
      result.flow.buffer,
      result.sediment.buffer,
      result.ao.buffer,
      result.packedRgba.buffer,
    ],
  });
};
