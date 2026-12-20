export interface MetricDefinition {
  id: string;
  name: string;
  objectTypeId: string;
  expression: (objects: any[]) => number;
  description?: string;
  tags: string[];
}

export class MetricRegistry {
  private metrics = new Map();

  registerMetric(metric) {
    if (this.metrics.has(metric.id)) {
      throw new Error(`Metric definition ${metric.id} already exists`);
    }
    this.metrics.set(metric.id, metric);
  }

  getMetric(id) {
    return this.metrics.get(id);
  }

  evaluate(metricId, objects) {
    const metric = this.metrics.get(metricId);
    if (!metric) {
      throw new Error(`Metric ${metricId} not found`);
    }
    const filtered = objects.filter(o => o.objectTypeId === metric.objectTypeId);
    return metric.expression(filtered);
  }
}
