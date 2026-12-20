import test from "node:test";
import assert from "node:assert/strict";
import { MetricRegistry } from "../ontology/metrics.js";

test("MetricRegistry registers and evaluates metrics", () => {
  const metrics = new MetricRegistry();
  metrics.registerMetric({
    id: 'success_rate',
    name: 'Success Rate',
    objectTypeId: 'Generation',
    expression: (objs) => {
      if (objs.length === 0) return 0;
      const successful = objs.filter(o => o.properties.status === 'success');
      return successful.length / objs.length;
    },
    tags: ['kpi']
  });

  const objs = [
    { objectTypeId: 'Generation', properties: { status: 'success' } },
    { objectTypeId: 'Generation', properties: { status: 'success' } },
    { objectTypeId: 'Generation', properties: { status: 'failed' } },
    { objectTypeId: 'Generation', properties: { status: 'success' } }
  ];

  const rate = metrics.evaluate('success_rate', objs);
  assert.strictEqual(rate, 0.75);
});

test("MetricRegistry throws on duplicate metric ID", () => {
  const metrics = new MetricRegistry();
  const def = {
    id: 'test_metric',
    name: 'Test',
    objectTypeId: 'Test',
    expression: () => 0,
    tags: []
  };
  metrics.registerMetric(def);
  assert.throws(() => metrics.registerMetric(def));
});
