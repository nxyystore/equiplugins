/**
 * Tiny indirection so the settings definition can trigger a server restart
 * without importing the server module (which imports settings).
 */
export const runtime: { restart: () => void } = {
    restart: () => undefined
};
