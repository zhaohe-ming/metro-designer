import {
  hydrateRidershipResult,
  NetworkRidershipResult,
  SolveRidershipParams
} from './ridership';
import type { RidershipWorkerRequest, RidershipWorkerResponse } from './ridership.worker';

export interface RidershipWorkerHandle {
  solve: (params: SolveRidershipParams) => Promise<NetworkRidershipResult>;
  cancel: () => void;
  dispose: () => void;
}

export function isRidershipWorkerSupported(): boolean {
  return typeof Worker !== 'undefined';
}

/**
 * 创建带取消与竞态淘汰能力的大线网客流预测 Worker 客户端。
 * 通过动态 import 延迟加载 Worker 构造模块，既让 Webpack 5 自动打包独立 Worker chunk，
 * 又避免小线网与无 Worker 环境加载额外代码。
 */
export function createRidershipWorkerClient(
  workerFactory?: () => Worker
): RidershipWorkerHandle | null {
  if (!workerFactory && !isRidershipWorkerSupported()) return null;

  let worker: Worker | null = null;
  let seq = 0;
  let pending: {
    reqId: number;
    resolve: (res: NetworkRidershipResult) => void;
    reject: (err: Error) => void;
  } | null = null;

  const attachWorkerHandlers = (instance: Worker) => {
    instance.onmessage = (event: MessageEvent<RidershipWorkerResponse>) => {
      const msg = event.data;
      if (!pending || msg.reqId !== pending.reqId) return;
      const current = pending;
      pending = null;
      if (msg.ok && msg.result) {
        current.resolve(hydrateRidershipResult(msg.result));
      } else {
        current.reject(new Error(msg.error || 'Ridership worker solve failed'));
      }
    };
    instance.onerror = (err) => {
      const current = pending;
      pending = null;
      worker?.terminate();
      worker = null;
      if (current) {
        current.reject(new Error(err?.message || 'Ridership worker error'));
      }
    };
  };

  const ensureWorker = async (): Promise<Worker> => {
    if (worker) return worker;
    const instance = workerFactory
      ? workerFactory()
      : (await import('./spawnRidershipWorker')).spawnRidershipWorker();
    attachWorkerHandlers(instance);
    worker = instance;
    return instance;
  };

  const cancel = () => {
    seq += 1;
    if (pending) {
      const current = pending;
      pending = null;
      current.reject(new Error('RIDERSHIP_CANCELLED'));
    }
    if (worker) {
      worker.terminate();
      worker = null;
    }
  };

  const solve = (params: SolveRidershipParams): Promise<NetworkRidershipResult> => {
    const reqId = ++seq;
    if (pending) {
      const prev = pending;
      pending = null;
      prev.reject(new Error('RIDERSHIP_SUPERSEDED'));
    }
    return new Promise<NetworkRidershipResult>((resolve, reject) => {
      pending = { reqId, resolve, reject };
      ensureWorker()
        .then((w) => {
          if (!pending || pending.reqId !== reqId) return;
          const req: RidershipWorkerRequest = { reqId, params };
          w.postMessage(req);
        })
        .catch((err) => {
          if (pending && pending.reqId === reqId) {
            pending = null;
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        });
    });
  };

  return {
    solve,
    cancel,
    dispose: cancel
  };
}
