import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

@Injectable()
export class MetricsService {
  private readonly registry: Registry;
  private readonly requestCounter: Counter<string>;
  private readonly latencyHistogram: Histogram<string>;
  private readonly errorCounter: Counter<string>;
  private readonly keyAvailableGauge: Gauge<string>;

  constructor() {
    this.registry = new Registry();
    collectDefaultMetrics({ register: this.registry });
    this.requestCounter = new Counter({
      name: 'gateway_requests_total',
      help: '网关总请求数',
      labelNames: ['provider', 'status'],
      registers: [this.registry],
    });
    this.latencyHistogram = new Histogram({
      name: 'gateway_latency_ms',
      help: '网关请求延迟',
      labelNames: ['provider'],
      buckets: [50, 100, 300, 500, 1000, 3000, 5000, 10000],
      registers: [this.registry],
    });
    this.errorCounter = new Counter({
      name: 'gateway_errors_total',
      help: '网关错误计数',
      labelNames: ['code'],
      registers: [this.registry],
    });
    this.keyAvailableGauge = new Gauge({
      name: 'gateway_available_keys',
      help: '可用 key 数量',
      labelNames: ['provider'],
      registers: [this.registry],
    });
  }

  incRequest(provider: string, status: string): void {
    this.requestCounter.inc({ provider, status });
  }

  observeLatency(provider: string, latencyMs: number): void {
    this.latencyHistogram.observe({ provider }, latencyMs);
  }

  incError(code: string): void {
    this.errorCounter.inc({ code });
  }

  setAvailableKeys(provider: string, count: number): void {
    this.keyAvailableGauge.set({ provider }, count);
  }

  async getMetricsText(): Promise<string> {
    return this.registry.metrics();
  }
}
