// Share links: the whole project (circuit + both programs) lives in the URL
// fragment, deflate-compressed, so nothing is uploaded anywhere.
import type { Circuit } from './circuit/model';
import type { Lang } from './sim/shared';

export interface Shared {
  circuit: Circuit;
  code: Record<Lang, string>;
  lang: Lang;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

const toB64 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export async function encodeShare(data: Shared): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(data));
  return toB64(await pipe(json, new CompressionStream('deflate-raw')));
}

export async function decodeShare(text: string): Promise<Shared | null> {
  try {
    const json = new TextDecoder().decode(await pipe(fromB64(text), new DecompressionStream('deflate-raw')));
    const d = JSON.parse(json) as Shared;
    if (!Array.isArray(d?.circuit?.parts) || !Array.isArray(d.circuit.wires)) return null;
    if (typeof d.code?.arduino !== 'string' || typeof d.code?.micropython !== 'string') return null;
    return { circuit: d.circuit, code: { arduino: d.code.arduino, micropython: d.code.micropython }, lang: d.lang === 'micropython' ? 'micropython' : 'arduino' };
  } catch {
    return null;
  }
}

export const SHARE_PREFIX = '#d=';
