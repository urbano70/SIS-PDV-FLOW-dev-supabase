import { cpus } from 'node:os';

function hostCpu() {
  let idle = 0;
  let total = 0;
  for (const { times } of cpus()) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total };
}

export function startDevTelemetry() {
  const samples: {
    at: number;
    cpu: number | null;
    processCpu: number;
    rss: number;
    http: number;
    events: number;
  }[] = [];
  let previousHost = hostCpu();
  let previousProcess = process.cpuUsage();
  let previousTime = performance.now();
  let http = 0;
  let events = 0;
  const timer = setInterval(() => {
    const host = hostCpu();
    const usage = process.cpuUsage();
    const now = performance.now();
    const ticks = host.total - previousHost.total;
    const usedMicros = usage.user + usage.system - previousProcess.user - previousProcess.system;
    samples.push({
      at: Date.now(),
      cpu: ticks > 0 ? Math.min(100, Math.max(0, 100 * (1 - (host.idle - previousHost.idle) / ticks))) : null,
      processCpu: usedMicros / ((now - previousTime) * 10),
      rss: process.memoryUsage().rss,
      http,
      events,
    });
    while (samples.length && samples[0].at <= Date.now() - 3600000) samples.shift();
    previousHost = host;
    previousProcess = usage;
    previousTime = now;
    http = events = 0;
  }, 15000);
  timer.unref();
  return {
    samples,
    request: () => {
      http++;
    },
    event: () => {
      events++;
    },
    stop: () => clearInterval(timer),
  };
}
