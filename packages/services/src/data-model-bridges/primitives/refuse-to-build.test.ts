import { SubjectBuildingNotSupportedError } from '../errors.js';
import type { BridgeEntities } from '../types.js';
import { refuseToBuild } from './refuse-to-build.js';

describe('refuseToBuild', () => {
  it('returns a builder that throws the named error for its own type and version', () => {
    const builder = refuseToBuild('DigitalFacilityRecord', '0.8.0');

    expect(() => builder({} as BridgeEntities)).toThrow(SubjectBuildingNotSupportedError);
    expect(() => builder({} as BridgeEntities)).toThrow(
      'Building a DigitalFacilityRecord 0.8.0 credential subject is not supported; this bridge only extracts.',
    );
  });

  it('does not throw until the builder is called', () => {
    expect(() => refuseToBuild('DigitalConformityCredential', '0.8.0')).not.toThrow();
  });
});
