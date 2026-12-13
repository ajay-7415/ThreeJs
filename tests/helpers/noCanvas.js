import { afterAll, vi } from 'vitest';

// These DOM tests exercise the UI fallback when a drawing context is unavailable.
const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
afterAll(() => getContext.mockRestore());
