/** Thrown when a bridge is asked to build a subject for a version it only reads. */
export class SubjectBuildingNotSupportedError extends Error {
  constructor(dataModelType: string, version: string) {
    super(`Building a ${dataModelType} ${version} credential subject is not supported; this bridge only extracts.`);
    this.name = 'SubjectBuildingNotSupportedError';
  }
}
