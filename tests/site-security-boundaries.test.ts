import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { hasLocalMatch } from 'next/dist/shared/lib/match-local-pattern';
import config from '../next.config';
import { proxy } from '../src/proxy';
import { LOWWIN_HOME_BANNER_SRC } from '../src/lib/brand';

describe('staff document policy', () => {
  it('gives the framework and browser the same fresh staff script nonce', async () => {
    const request = new NextRequest('https://localhost/admin/login', {
      headers: {'Content-Security-Policy': "script-src 'unsafe-inline'"},
    });
    const first = await proxy(request);
    const second = await proxy(request);
    const policy = first.headers.get('content-security-policy');
    expect(policy).toMatch(/'nonce-[\w+/]{24}'/);
    expect(policy).toContain("'strict-dynamic'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain('unsafe-inline');
    expect(first.headers.get('x-middleware-request-content-security-policy')).toBe(policy);
    expect(first.headers.get('x-frame-options')).toBe('DENY');
    expect(second.headers.get('content-security-policy')).not.toBe(policy);
  });

  it('keeps the Mini App launch embeddable', async () => {
    const response = await proxy(new NextRequest('https://localhost/telegram'));
    expect(response.headers.has('x-frame-options')).toBe(false);
    expect(response.headers.get('content-security-policy') ?? '').not.toContain("frame-ancestors 'none'");
  });
});

describe('shared image optimizer', () => {
  const allowed = (path: string) => hasLocalMatch(config.images?.localPatterns, path);
  it('accepts bundled public artwork and provider icons', () => {
    expect(allowed(LOWWIN_HOME_BANNER_SRC.en)).toBe(true);
    expect(allowed('/icons/payments/mpesa.png')).toBe(true);
    expect(allowed('/logo.png?v=forest-1')).toBe(true);
  });
  it('keeps uploaded media, application routes and unlisted artwork out of the shared cache', () => {
    for (const path of ['/api/media/93cd858c-8619-43c5-bc7b-6c98533fe737', '/admin', '/api/me', '/images/private.webp', '/logo.png?anything=1']) {
      expect(allowed(path)).toBe(false);
    }
  });
});
