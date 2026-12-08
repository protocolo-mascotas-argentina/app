import type { Species } from './types';
import { fold } from './vocab';

/**
 * Breed catalogue, as the draft MEIDAM-AR annex docs/meidam-breed-id.md proposes it:
 *   1–999        dogs, by their FCI standard number
 *   9001–9999    dogs the FCI does not recognise, common in Argentina
 *   20001–29999  cats (no shared standard to borrow from)
 * Mixes have no code: "mestizo", "cruza de…", "común europeo" leave breed_id empty, they prove nothing.
 * A code belongs to one species. Codes outside this table but inside a species' range are kept (a newer
 * catalogue may have them), only shown without a name.
 */
export interface Breed { id: number; sp: Species; name: string; aliases?: string[] }

export const BREEDS: Breed[] = [
  // Dogs, FCI
  { id: 1, sp: 'D', name: 'Pointer Inglés', aliases: ['pointer'] },
  { id: 5, sp: 'D', name: 'Cocker Spaniel Inglés', aliases: ['cocker', 'cocker spaniel', 'cocker ingles'] },
  { id: 11, sp: 'D', name: 'Bull Terrier', aliases: ['bullterrier'] },
  { id: 12, sp: 'D', name: 'Fox Terrier de pelo liso', aliases: ['fox terrier pelo liso', 'fox terrier liso'] },
  { id: 15, sp: 'D', name: 'Pastor Belga', aliases: ['ovejero belga', 'malinois', 'pastor belga malinois'] },
  { id: 16, sp: 'D', name: 'Bobtail', aliases: ['antiguo pastor ingles', 'old english sheepdog'] },
  { id: 45, sp: 'D', name: 'Boyero de Berna', aliases: ['bernes de la montana', 'bernes', 'boyero de berna'] },
  { id: 50, sp: 'D', name: 'Terranova', aliases: ['newfoundland'] },
  { id: 61, sp: 'D', name: 'San Bernardo' },
  { id: 65, sp: 'D', name: 'Maltés', aliases: ['maltes', 'bichon maltes'] },
  { id: 76, sp: 'D', name: 'Staffordshire Bull Terrier', aliases: ['staffordshire', 'staffy'] },
  { id: 85, sp: 'D', name: 'West Highland White Terrier', aliases: ['westie', 'west highland'] },
  { id: 86, sp: 'D', name: 'Yorkshire Terrier', aliases: ['yorkshire', 'yorki', 'yorkie'] },
  { id: 88, sp: 'D', name: 'Pastor de Shetland', aliases: ['shetland', 'sheltie'] },
  { id: 97, sp: 'D', name: 'Pomerania', aliases: ['pomerania', 'lulu de pomerania', 'spitz aleman', 'spitz'] },
  { id: 99, sp: 'D', name: 'Weimaraner', aliases: ['braco de weimar'] },
  { id: 101, sp: 'D', name: 'Bulldog Francés', aliases: ['bulldog frances', 'buldog frances', 'frances'] },
  { id: 111, sp: 'D', name: 'Golden Retriever', aliases: ['golden', 'golden retriver', 'goldens'] },
  { id: 120, sp: 'D', name: 'Setter Irlandés', aliases: ['setter irlandes', 'setter'] },
  { id: 122, sp: 'D', name: 'Labrador Retriever', aliases: ['labrador', 'labradora', 'labrador retriver'] },
  { id: 136, sp: 'D', name: 'Cavalier King Charles Spaniel', aliases: ['cavalier', 'cavalier king charles'] },
  { id: 143, sp: 'D', name: 'Dóberman', aliases: ['doberman', 'dobermann'] },
  { id: 144, sp: 'D', name: 'Bóxer', aliases: ['boxer'] },
  { id: 147, sp: 'D', name: 'Rottweiler', aliases: ['rotweiler', 'rottweiller', 'rott'] },
  { id: 148, sp: 'D', name: 'Dachshund (Salchicha)', aliases: ['dachshund', 'salchicha', 'perro salchicha', 'teckel'] },
  { id: 149, sp: 'D', name: 'Bulldog Inglés', aliases: ['bulldog ingles', 'buldog ingles'] },
  { id: 153, sp: 'D', name: 'Dálmata', aliases: ['dalmata'] },
  { id: 156, sp: 'D', name: 'Collie', aliases: ['collie de pelo largo', 'rough collie'] },
  { id: 158, sp: 'D', name: 'Greyhound', aliases: ['galgo ingles'] },
  { id: 161, sp: 'D', name: 'Beagle', aliases: ['beagel', 'bigle'] },
  { id: 162, sp: 'D', name: 'Whippet' },
  { id: 163, sp: 'D', name: 'Basset Hound', aliases: ['basset'] },
  { id: 166, sp: 'D', name: 'Ovejero Alemán', aliases: ['ovejero aleman', 'pastor aleman', 'ovejero', 'ovejera alemana'] },
  { id: 167, sp: 'D', name: 'Cocker Spaniel Americano', aliases: ['cocker americano'] },
  { id: 169, sp: 'D', name: 'Fox Terrier de pelo duro', aliases: ['fox terrier pelo duro', 'fox terrier duro'] },
  { id: 172, sp: 'D', name: 'Caniche', aliases: ['caniche', 'caniche toy', 'caniche mini', 'poodle', 'french poodle', 'canichito'] },
  { id: 181, sp: 'D', name: 'Schnauzer Gigante', aliases: ['schnauzer gigante'] },
  { id: 182, sp: 'D', name: 'Schnauzer', aliases: ['schnauzer mediano', 'schnauzer estandar'] },
  { id: 183, sp: 'D', name: 'Schnauzer Miniatura', aliases: ['schnauzer mini', 'schnauzer miniatura'] },
  { id: 197, sp: 'D', name: 'Mastín Napolitano', aliases: ['mastin napolitano'] },
  { id: 205, sp: 'D', name: 'Chow Chow', aliases: ['chow chow', 'chow'] },
  { id: 207, sp: 'D', name: 'Pekinés', aliases: ['pekines', 'pequines'] },
  { id: 208, sp: 'D', name: 'Shih Tzu', aliases: ['shih tzu', 'shitzu', 'shih-tzu', 'shitsu'] },
  { id: 212, sp: 'D', name: 'Samoyedo', aliases: ['samoyed'] },
  { id: 215, sp: 'D', name: 'Bichón Frisé', aliases: ['bichon frise', 'bichon'] },
  { id: 218, sp: 'D', name: 'Chihuahua', aliases: ['chiguagua', 'chihuaha'] },
  { id: 227, sp: 'D', name: 'Lhasa Apso', aliases: ['lhasa', 'lasa apso'] },
  { id: 235, sp: 'D', name: 'Gran Danés', aliases: ['gran danes', 'dogo aleman'] },
  { id: 253, sp: 'D', name: 'Pug', aliases: ['carlino', 'pug'] },
  { id: 255, sp: 'D', name: 'Akita Inu', aliases: ['akita', 'akita inu'] },
  { id: 257, sp: 'D', name: 'Shiba Inu', aliases: ['shiba'] },
  { id: 270, sp: 'D', name: 'Husky Siberiano', aliases: ['husky', 'husky siberiano', 'siberiano'] },
  { id: 285, sp: 'D', name: 'Galgo Español', aliases: ['galgo', 'galgo espanol'] },
  { id: 286, sp: 'D', name: 'American Staffordshire Terrier', aliases: ['amstaff', 'american staffordshire'] },
  { id: 292, sp: 'D', name: 'Dogo Argentino', aliases: ['dogo', 'dogo argentino'] },
  { id: 297, sp: 'D', name: 'Border Collie', aliases: ['border', 'border collie'] },
  { id: 309, sp: 'D', name: 'Shar Pei', aliases: ['shar pei', 'sharpei', 'shar-pei'] },
  { id: 342, sp: 'D', name: 'Pastor Australiano', aliases: ['australiano', 'australian shepherd', 'aussie'] },
  { id: 343, sp: 'D', name: 'Cane Corso', aliases: ['cane corso', 'corso'] },
  { id: 345, sp: 'D', name: 'Jack Russell Terrier', aliases: ['jack russell', 'jack russel'] },
  { id: 353, sp: 'D', name: 'Cimarrón Uruguayo', aliases: ['cimarron', 'cimarron uruguayo'] },
  // Dogs outside the FCI
  { id: 9001, sp: 'D', name: 'Pitbull', aliases: ['pitbull', 'pit bull', 'pit', 'american pit bull terrier', 'pitbull terrier'] },
  { id: 9002, sp: 'D', name: 'American Bully', aliases: ['bully', 'american bully'] },
  // Cats
  { id: 20001, sp: 'C', name: 'Siamés', aliases: ['siames', 'siamesa'] },
  { id: 20002, sp: 'C', name: 'Persa', aliases: ['persa'] },
  { id: 20003, sp: 'C', name: 'Angora Turco', aliases: ['angora', 'angora turco'] },
  { id: 20004, sp: 'C', name: 'Maine Coon', aliases: ['maine coon', 'mainecoon'] },
  { id: 20005, sp: 'C', name: 'Bengalí', aliases: ['bengali', 'bengal'] },
  { id: 20006, sp: 'C', name: 'Ragdoll' },
  { id: 20007, sp: 'C', name: 'Británico de pelo corto', aliases: ['britanico', 'british shorthair', 'british'] },
  { id: 20008, sp: 'C', name: 'Esfinge (Sphynx)', aliases: ['sphynx', 'esfinge'] },
  { id: 20009, sp: 'C', name: 'Azul Ruso', aliases: ['azul ruso', 'ruso azul'] },
  { id: 20010, sp: 'C', name: 'Exótico de pelo corto', aliases: ['exotico'] },
  { id: 20011, sp: 'C', name: 'Siberiano', aliases: ['siberiano', 'gato siberiano'] },
  { id: 20012, sp: 'C', name: 'Himalayo', aliases: ['himalayo'] },
  { id: 20013, sp: 'C', name: 'Bosque de Noruega', aliases: ['bosque de noruega', 'noruego'] },
  { id: 20014, sp: 'C', name: 'Scottish Fold', aliases: ['scottish', 'scottish fold'] },
  { id: 20015, sp: 'C', name: 'Abisinio', aliases: ['abisinio', 'abisinia'] },
  { id: 20016, sp: 'C', name: 'Sagrado de Birmania', aliases: ['birmano', 'sagrado de birmania'] },
  { id: 20017, sp: 'C', name: 'Burmés', aliases: ['burmes'] },
];

export const BREED_BY_ID = new Map(BREEDS.map((b) => [b.id, b]));
export const breedsFor = (sp: Species) => BREEDS.filter((b) => b.sp === sp).sort((a, b) => a.name.localeCompare(b.name, 'es'));

/** The species a code belongs to, or null if it is in no range. */
export function breedSpecies(id: unknown): Species | null {
  if (typeof id !== 'number' || !Number.isInteger(id)) return null;
  if ((id >= 1 && id <= 999) || (id >= 9001 && id <= 9999)) return 'D';
  if (id >= 20001 && id <= 29999) return 'C';
  return null;
}

export const breedName = (id: number | null | undefined) => (id == null ? null : BREED_BY_ID.get(id)?.name ?? null);

const norm = (s: string) => fold(s).replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Words that make a breed claim a mix or a guess: no code then. */
const MIX = /\b(mestiz\w*|cruz\w*|mezcl\w*|callejer\w*|sin raza|comun europeo|comun|tipo|parecid\w*|onda|estilo|similar|x)\b/;

const INDEX: Record<Species, [string, number][]> = { D: [], C: [] };
for (const b of BREEDS) for (const a of new Set([b.name, ...(b.aliases ?? [])].map(norm))) INDEX[b.sp].push([a, b.id]);
for (const sp of ['D', 'C'] as const) INDEX[sp].sort((x, y) => y[0].length - x[0].length); // longest alias first

const cache = new Map<string, number | null>();

/**
 * The code for a free-text breed: an exact alias, or else the one breed whose aliases appear as whole words
 * ("caniche toy blanco" is a Caniche). Mixes, hedges ("tipo labrador") and text naming two breeds give null.
 */
export function resolveBreed(sp: Species, text: string | null | undefined): number | null {
  if (!text) return null;
  const t = norm(text);
  if (!t) return null;
  const key = sp + t;
  if (cache.has(key)) return cache.get(key)!;
  let out: number | null = null;
  if (!MIX.test(t)) {
    const exact = INDEX[sp].find(([a]) => a === t);
    if (exact) out = exact[1];
    else {
      const ids = new Set<number>();
      let rest = ` ${t} `;
      for (const [a, id] of INDEX[sp]) {
        if (rest.includes(` ${a} `)) {
          ids.add(id);
          rest = rest.replace(` ${a} `, ' | '); // "golden retriever" must not also count as a bare "retriever"
        }
      }
      out = ids.size === 1 ? [...ids][0] : null;
    }
  }
  if (cache.size > 2000) cache.clear();
  cache.set(key, out);
  return out;
}

/** The code a case is compared with: the author's signed one, or else what its free text resolves to. */
export function breedIdOf(c: { sp: Species; breed: string | null; bid?: number | null }): number | null {
  if (c.bid != null) return breedSpecies(c.bid) === c.sp ? c.bid : null;
  return resolveBreed(c.sp, c.breed);
}
