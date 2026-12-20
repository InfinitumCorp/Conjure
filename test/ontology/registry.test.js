
import test from "node:test";
import assert from "node:assert/strict";
import { OntologyRegistry } from "../src/ontology/registry.js";

test("OntologyRegistry should register and retrieve object types", () => {
  const registry = new OntologyRegistry();
  const type = {
    id: 'test',
    name: 'Test',
    schemaVersion: 1,
    properties: { val: 'string' as const },
    tags: [],
    createdAt: Date.now()
  };
  registry.registerObjectType(type);
  assert.strictEqual(registry.getObjectType('test'), type);
});

test("OntologyRegistry should throw on duplicate ID", () => {
  const registry = new OntologyRegistry();
  const type = {
    id: 'test',
    name: 'Test',
    schemaVersion: 1,
    properties: {},
    tags: [],
    createdAt: Date.now()
  };
  registry.registerObjectType(type);
  assert.throws(() => registry.registerObjectType(type));
});
