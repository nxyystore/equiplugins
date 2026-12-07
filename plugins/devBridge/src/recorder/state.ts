import type { FluxRecord, FrameRecord, HttpRecord } from "./types";
import { Recorder } from "./store";

export const httpRecorder = new Recorder<HttpRecord>(1000);
export const frameRecorder = new Recorder<FrameRecord>(2000);
export const fluxRecorder = new Recorder<FluxRecord>(2000);

export function applyBufferSize(size: number): void {
    httpRecorder.setCap(size);
    frameRecorder.setCap(size * 2);
    fluxRecorder.setCap(size * 2);
}

export function clearAll(): void {
    httpRecorder.clear();
    frameRecorder.clear();
    fluxRecorder.clear();
}
