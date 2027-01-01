import { create } from 'zustand';

import type { MapArea } from '@/src/engines/mapArea';

interface MapAreaState {
  /** What the map shows, updated when a pan or zoom settles. Null before then. */
  area: MapArea | null;
  setArea: (area: MapArea) => void;
  /** Goes up each time someone asks for the whole city; ZonnieMap zooms out. */
  wholeCityRequests: number;
  showWholeCity: () => void;
}

export const useMapAreaStore = create<MapAreaState>((set) => ({
  area: null,
  setArea: (area) => set({ area }),
  wholeCityRequests: 0,
  showWholeCity: () => set((s) => ({ wholeCityRequests: s.wholeCityRequests + 1 })),
}));
