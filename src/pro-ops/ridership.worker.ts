import {
  SerializedRidershipResult,
  SolveRidershipParams,
  solveNetworkRidershipSerializable
} from './ridership';

export interface RidershipWorkerRequest {
  reqId: number;
  params: SolveRidershipParams;
}

export interface RidershipWorkerResponse {
  reqId: number;
  ok: boolean;
  result?: SerializedRidershipResult;
  error?: string;
}

const workerScope = globalThis as unknown as {
  onmessage: ((ev: MessageEvent<RidershipWorkerRequest>) => void) | null;
  postMessage: (message: RidershipWorkerResponse, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (event: MessageEvent<RidershipWorkerRequest>) => {
  const { reqId, params } = event.data;
  try {
    const result = solveNetworkRidershipSerializable(params);
    const transfers: Transferable[] = [];
    if (result.odContext) {
      transfers.push(
        result.odContext.adjOffsets.buffer,
        result.odContext.adjTo.buffer,
        result.odContext.adjCost.buffer,
        result.odContext.originWeights.buffer,
        result.odContext.destWeights.buffer
      );
    }
    workerScope.postMessage({ reqId, ok: true, result }, transfers);
  } catch (err) {
    workerScope.postMessage({
      reqId,
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    });
  }
};
