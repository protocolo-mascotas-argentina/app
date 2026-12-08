import { getBlob } from './db';
import { digest16 } from './bytes';
import { makePhotos } from './image';
import type { GalleryItem, PetCase } from './types';

/** One gallery photo with whatever bytes this phone holds for it. Missing bytes come later from a peer or a backup. */
export interface Shot {
  item: GalleryItem;
  thumb: Uint8Array | null;
  hd: Uint8Array | null;
}

/** Turns a picked file into a gallery entry. The caller stores the bytes (putBlobs) when the case is saved. */
export async function makeShot(file: Blob): Promise<Shot> {
  const { thumb, hd, ph } = await makePhotos(file);
  return { item: { d: await digest16(thumb), hd: hd ? await digest16(hd) : null, ph }, thumb, hd };
}

export async function loadShots(c: Pick<PetCase, 'gal'>): Promise<Shot[]> {
  return Promise.all((c.gal ?? []).map(async (item) => ({ item, thumb: await getBlob(item.d), hd: await getBlob(item.hd) })));
}
