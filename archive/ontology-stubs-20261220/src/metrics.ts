export interface MetricDefinition {
  id: string;
  name: string;
  objectTypeId: string;
  expression: (objects: any[]) => number;
  description?: string;
  tags: string[];
}

export class MetricRegistry {
  private metrics: Map<string, MetricDefinition> = new Map();

  registerMetric(metric: MetricDefinition): void {
    if (this.metrics.has(metric.id)) {
      throw new Error(`Metric definition ${metric.id} already exists`);
    }
    this.metrics.set(metric.id, metric);
  }

  getMetric(id: string): MetricDefinition | undefined {
    return this.metrics.get(id);
  }

  evaluate(metricId: string, objects: any[]): number {
    const metric = this.metrics.get(metricId);
    if (!metric) {
      throw new Error(`Metric ${metricId} not found`);
    }
    const filtered = objects.filter(o => o.objectTypeId === metric.objectTypeId);
    return metric.expression(filtered);
  }
}
