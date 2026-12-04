export function spawnRidershipWorker(): Worker {
  return new Worker(new URL('./ridership.worker.ts', import.meta.url));
}
