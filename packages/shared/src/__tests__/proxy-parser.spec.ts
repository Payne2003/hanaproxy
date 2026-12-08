import { describe, expect, it } from 'vitest';
import { formatProxyLine, parseProxyLine } from '../proxy-parser';

describe('parseProxyLine', () => {
  it('parses standard IPv4 line', () => {
    const res = parseProxyLine('198.51.100.12:8080:hana_user:Str0ngPass!', 1);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data).toEqual({
        lineNumber: 1,
        host: '198.51.100.12',
        port: 8080,
        ipVersion: 4,
        username: 'hana_user',
        password: 'Str0ngPass!'
      });
    }
  });

  it('parses bracketed IPv6 line', () => {
    const res = parseProxyLine('[2001:db8:85a3::8a2e:370:7334]:1080:user6:pass:with:colon', 2);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.host).toBe('2001:db8:85a3::8a2e:370:7334');
      expect(res.data.ipVersion).toBe(6);
      expect(res.data.port).toBe(1080);
      expect(res.data.username).toBe('user6');
      expect(res.data.password).toBe('pass:with:colon');
    }
  });

  it('parses unbracketed IPv6 line', () => {
    const res = parseProxyLine('2001:db8::1:9000:v6user:v6pass', 3);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.host).toBe('2001:db8::1');
      expect(res.data.ipVersion).toBe(6);
      expect(res.data.port).toBe(9000);
      expect(res.data.username).toBe('v6user');
      expect(res.data.password).toBe('v6pass');
    }
  });

  it('rejects invalid IP, port, or missing fields without leaking credentials', () => {
    const badIp = parseProxyLine('999.999.999.999:8080:secretuser:secretpass', 4);
    expect(badIp.ok).toBe(false);
    if (!badIp.ok) {
      expect(badIp.error).toBe('INVALID_IP_ADDRESS');
      expect(badIp.error).not.toContain('secretpass');
    }

    const badPort = parseProxyLine('198.51.100.12:70000:u:p', 5);
    expect(badPort.ok).toBe(false);
    if (!badPort.ok) {
      expect(badPort.error).toBe('PORT_OUT_OF_RANGE');
    }
  });

  it('formats IPv4 and IPv6 lines properly', () => {
    expect(
      formatProxyLine({
        host: '198.51.100.12',
        port: 8080,
        ipVersion: 4,
        username: 'u',
        password: 'p'
      })
    ).toBe('198.51.100.12:8080:u:p');

    expect(
      formatProxyLine({
        host: '2001:db8::1',
        port: 1080,
        ipVersion: 6,
        username: 'u',
        password: 'p'
      })
    ).toBe('[2001:db8::1]:1080:u:p');
  });
});
