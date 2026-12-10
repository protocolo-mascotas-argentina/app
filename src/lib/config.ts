/**
 * Deployment settings, read at build time from VITE_* variables (see .env.example). The defaults are the official
 * Misión Mascota deployment; a fork sets its own in .env.local.
 */
const env = import.meta.env as Record<string, string | undefined>;

/** Map tile URL template. Heavy use of tile.openstreetmap.org breaks the OSM tile policy: forks should use their own. */
export const TILE_URL = env.VITE_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';


/**
 * Public key (base64url Ed25519) of the root that certifies misionmascota.org's moderation keys (lib/moderation.ts).
 * Its private half is kept offline (scripts/moderation-root.mjs). Empty: this build obeys no removals.
 * A fork with its own moderators sets its own.
 */
export const MODERATION_ROOT = env.VITE_MODERATION_ROOT ?? '';

/** Donation link shown in Ajustes. Empty hides the section. */
export const DONATE_URL = env.VITE_DONATE_URL ?? 'https://cafecito.app/misionmascota';

/** Where this build's source code is published (AGPL-3.0 §13). A modified build must point to its own. */
export const SOURCE_URL = env.VITE_SOURCE_URL || 'https://github.com/protocolo-mascotas-argentina/app';
