import { SubjectBuildingNotSupportedError } from '../errors.js';
import type { BridgeEntities, CredentialSubject } from '../types.js';

/**
 * The builder for a version whose bridge only extracts. `VersionSpec`
 * requires a builder, so an extract-only version supplies this one, which
 * refuses with {@link SubjectBuildingNotSupportedError} naming its own data
 * model type and version.
 */
export function refuseToBuild(dataModelType: string, version: string): (entities: BridgeEntities) => CredentialSubject {
  return () => {
    throw new SubjectBuildingNotSupportedError(dataModelType, version);
  };
}
