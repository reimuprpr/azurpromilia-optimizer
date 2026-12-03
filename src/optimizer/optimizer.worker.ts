import {
  OptimizerCancelledError,
  solveGearOptimizationAsync,
} from './solver';
import type {
  OptimizerWorkerRequest,
  OptimizerWorkerResponse,
} from './types';

interface WorkerScopeLike {
  postMessage(message: OptimizerWorkerResponse): void;
  onmessage: ((event: MessageEvent<OptimizerWorkerRequest>) => void) | null;
}

/**
 * Create a message handler for optimizer Web Worker requests with cooperative
 * cancellation and queued start support.
 */
export function createOptimizerWorkerHandler(
  postResponse: (msg: OptimizerWorkerResponse) => void,
): (msg: OptimizerWorkerRequest) => Promise<void> {
  let activeRequestId: string | null = null;
  const cancelledIds = new Set<string>();
  let queue: Promise<void> = Promise.resolve();

  return (msg: OptimizerWorkerRequest): Promise<void> => {
    if (msg.type === 'cancel') {
      cancelledIds.add(msg.requestId);
      if (activeRequestId === msg.requestId) {
        activeRequestId = null;
      }
      return queue;
    }

    // Starting a new request supersedes any previous active request
    if (activeRequestId && activeRequestId !== msg.requestId) {
      cancelledIds.add(activeRequestId);
    }
    cancelledIds.delete(msg.requestId);
    activeRequestId = msg.requestId;

    const run = async () => {
      if (cancelledIds.has(msg.requestId) || activeRequestId !== msg.requestId) {
        postResponse({ type: 'cancelled', requestId: msg.requestId });
        return;
      }

      try {
        const result = await solveGearOptimizationAsync(msg.config, {
          onProgress: (evaluated, total, elapsedMs) => {
            if (!cancelledIds.has(msg.requestId) && activeRequestId === msg.requestId) {
              postResponse({
                type: 'progress',
                requestId: msg.requestId,
                evaluated,
                total,
                elapsedMs,
              });
            }
          },
          shouldCancel: () =>
            cancelledIds.has(msg.requestId) || activeRequestId !== msg.requestId,
        });

        if (cancelledIds.has(msg.requestId) || activeRequestId !== msg.requestId) {
          postResponse({ type: 'cancelled', requestId: msg.requestId });
        } else {
          postResponse({ type: 'done', requestId: msg.requestId, result });
        }
      } catch (err) {
        if (err instanceof OptimizerCancelledError) {
          postResponse({ type: 'cancelled', requestId: msg.requestId });
        } else {
          postResponse({
            type: 'error',
            requestId: msg.requestId,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      } finally {
        cancelledIds.delete(msg.requestId);
        if (activeRequestId === msg.requestId) {
          activeRequestId = null;
        }
      }
    };

    queue = queue.then(run, run);
    return queue;
  };
}

// Bind to DedicatedWorkerGlobalScope when executed inside a Web Worker
if (typeof self !== 'undefined' && typeof (self as { document?: unknown }).document === 'undefined') {
  const scope = self as unknown as WorkerScopeLike;
  if (typeof scope.postMessage === 'function') {
    const handleMessage = createOptimizerWorkerHandler((res) => scope.postMessage(res));
    scope.onmessage = (event: MessageEvent<OptimizerWorkerRequest>) => {
      void handleMessage(event.data);
    };
  }
}
