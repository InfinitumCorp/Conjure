export interface ObjectType {
  id: string;
  name: string;
  schemaVersion: number;
  properties: Record<string, 'string' | 'number' | 'boolean' | 'date'>;
  tags: string[];
  createdAt: number;
}

export class OntologyRegistry {
  private objectTypes = new Map();

  registerObjectType(type) {
    if (this.objectTypes.has(type.id)) {
      throw new Error(`ObjectType ${type.id} already exists`);
    }
    this.objectTypes.set(type.id, type);
  }

  getObjectType(id) {
    return this.objectTypes.get(id);
  }
}
