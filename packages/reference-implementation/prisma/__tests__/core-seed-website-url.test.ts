import { resolveCoreSeedWebsiteUrl } from '../core-seed-website-url';

describe('resolveCoreSeedWebsiteUrl', () => {
  it('computes the specification page address when the entry sets no websiteUrl', () => {
    expect(resolveCoreSeedWebsiteUrl({ credentialType: 'DigitalProductPassport', version: '0.7.0' })).toBe(
      'https://untp.unece.org/docs/specification/DigitalProductPassport',
    );
  });

  it('stores the entry websiteUrl as given in place of the computed address', () => {
    expect(
      resolveCoreSeedWebsiteUrl({
        credentialType: 'DigitalProductPassport',
        version: '0.8.0',
        websiteUrl: 'https://untp.unece.org/docs/specification/product-passport/',
      }),
    ).toBe('https://untp.unece.org/docs/specification/product-passport/');
  });

  it('stores null when the entry sets websiteUrl to null', () => {
    expect(
      resolveCoreSeedWebsiteUrl({ credentialType: 'DigitalProductPassport', version: '0.8.0', websiteUrl: null }),
    ).toBeNull();
  });
});
