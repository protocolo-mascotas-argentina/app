/** Build info, injected by vite.config.ts (define). */
declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;
declare const __APP_BUILT__: string;

export const VERSION = __APP_VERSION__;
export const COMMIT = __APP_COMMIT__;
/** Build date (YYYY-MM-DD), or "dev" under the dev server. */
export const BUILT = __APP_BUILT__;

/** e.g. "0.1.0 (be5b5b2, 2026-12-07)". */
export const versionLabel = `${VERSION} (${COMMIT}, ${BUILT})`;
