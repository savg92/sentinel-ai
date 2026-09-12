import { ServiceUnavailableException } from '@nestjs/common';
import { FacesService, identityTierFor } from './faces.module';

describe('identityTierFor (05-data-model.md §3.4)', () => {
  it('maps roles to F_identity tiers', () => {
    expect(identityTierFor('family')).toBe('family');
    expect(identityTierFor('friend')).toBe('visitor');
    expect(identityTierFor('service')).toBe('visitor');
    expect(identityTierFor('visitor')).toBe('visitor');
    expect(identityTierFor('unknown')).toBe('unknown');
  });
});

describe('FacesService degraded mode (no Postgres)', () => {
  it('fails closed with 503 instead of corrupting data', async () => {
    const svc = new FacesService(null);
    await expect(svc.listProfiles()).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(svc.createProfile({ name: 'X' })).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(svc.unassigned()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
