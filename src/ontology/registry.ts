
export interface ObjectType {
  id: string;
  name: string;
  schemaVersion: number;
  properties: Record<string, 'string' | 'number' | 'boolean' | 'date'>;
  tags: string[];
  createdAt: number;
}

export class OntologyRegistry {
  private objectTypes: Map<string, ObjectType> = new Map();

  registerObjectType(type: ObjectType): void {
    if (this.objectTypes.has(type.id)) {
      throw new Error(`ObjectType ${type.id} already exists`);
    }
    this.objectTypes.set(type.id, type);
  }

  getObjectType(id: string): ObjectType | undefined {
    return this.objectTypes.get(id);
  }
}
