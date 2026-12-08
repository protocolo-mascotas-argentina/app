import { Encoder } from 'cbor-x';
import { own } from './bytes';

// Plain CBOR, no record extension, so any CBOR decoder can read a message.
const cbor = new Encoder({ useRecords: false, mapsAsObjects: true, tagUint8Array: false });

export const cborEncode = (v: unknown): Uint8Array => cbor.encode(v);
export const cborDecode = (b: Uint8Array): any => cbor.decode(b);

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  const out = new Response(new Blob([own(bytes)]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

/** Message = deflate-raw(CBOR). Built-in browser streams: no compression library to ship. */
export async function pack(msg: unknown): Promise<Uint8Array<ArrayBuffer>> {
  return pipe(cborEncode(msg), new CompressionStream('deflate-raw'));
}

export async function unpack(bytes: Uint8Array): Promise<any> {
  return cborDecode(await pipe(bytes, new DecompressionStream('deflate-raw')));
}
