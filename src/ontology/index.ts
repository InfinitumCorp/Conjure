
import { OntologyRegistry, ObjectType } from './registry';

const registry = new OntologyRegistry();

// Seed domain objects
const promptType: ObjectType = {
  id: 'prompt',
  name: 'Prompt',
  schemaVersion: 1,
  properties: {
    text: 'string',
    userId: 'string',
    createdAt: 'date'
  },
  tags: ['core'],
  createdAt: Date.now()
};

registry.registerObjectType(promptType);

export { registry };
