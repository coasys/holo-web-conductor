/**
 * Embedder entry point.
 *
 * index.ts is the conductor-facing API. This module additionally exposes
 * the ribosome and signing internals a host needs when it drives a cell
 * itself — AD4M's web executor runs the ribosome in a nested worker and
 * services signing and network through proxies.
 */
export * from './index';
export * from './ribosome/index';
export * from './signing/index';

// index.ts also declares ZomeCallRequest and re-exports
// @holochain/client's CellId; the ribosome's are the host-facing ones
// (callZome's request carries them), so they are re-exported explicitly
// to win the star-export conflict.
export type { ZomeCallRequest, CellId } from './ribosome/index';
