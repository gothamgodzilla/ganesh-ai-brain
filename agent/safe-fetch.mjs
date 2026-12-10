// Read-only public URL fetch used to gather evidence (e.g. for NemesisBuilder).
// HTTPS only, blocks private/loopback/link-local targets, small size cap, short timeout.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const MAX_BYTES = 200_000;
const MAX_REDIRECTS = 3;

function isPrivateAddress(ip) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 10 || a === 127 || a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:');
}

async function assertPublicHttps(rawUrl) {
  const url = new URL(rawUrl);
  if (url.protocol !== 'https:') throw new Error('Only https URLs are fetched');
  if (url.username || url.password) throw new Error('Credentials in URL are not allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) {
    throw new Error('URL resolves to a private or reserved address');
  }
  return url;
}

function htmlToText(html) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? '';
  const description = /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i.exec(html)?.[1] ?? '';
  const body = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return { title, description, text: body };
}

export async function safeFetchPage(rawUrl, { timeoutMs = 8000 } = {}) {
  let current = await assertPublicHttps(rawUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(current, {
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'user-agent': 'GaneshBrain/2.0 (+research-only)', accept: 'text/html,text/plain' },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        current = await assertPublicHttps(new URL(res.headers.get('location'), current).toString());
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const reader = res.body?.getReader();
      let received = 0;
      const chunks = [];
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.length;
        chunks.push(value);
        if (received >= MAX_BYTES) {
          await reader.cancel();
          break;
        }
      }
      const html = new TextDecoder().decode(Buffer.concat(chunks.map((c) => Buffer.from(c))));
      const page = htmlToText(html);
      return { url: current.toString(), ...page, excerpt: page.text.slice(0, 4000) };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Too many redirects');
}
