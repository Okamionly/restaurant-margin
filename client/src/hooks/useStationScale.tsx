/**
 * Balance Bluetooth partagée entre la Station Inventaire (/station) et la Station Recettes
 * (/station-recettes) — 2026-12-19.
 *
 * useScale() garde l'appareil BLE dans l'état d'un composant : deux pages = deux instances
 * = deux appairages. Le ScaleProvider appelle useScale() UNE fois, au niveau de la route
 * parente des deux stations (StationsShell). Passer d'une station à l'autre ne démonte pas
 * le parent : la balance reste connectée, l'auto-reconnexion et le mode kiosque (persistés
 * par useScale dans localStorage) restent tels quels.
 */
import { createContext, useContext, type ReactNode } from 'react';
import { useScale } from './useScale';

export type StationScale = ReturnType<typeof useScale>;

const ScaleContext = createContext<StationScale | null>(null);

export function ScaleProvider({ children }: { children: ReactNode }) {
  const scale = useScale();
  return <ScaleContext.Provider value={scale}>{children}</ScaleContext.Provider>;
}

export function useStationScale(): StationScale {
  const scale = useContext(ScaleContext);
  if (!scale) throw new Error('useStationScale doit être utilisé sous <ScaleProvider> (voir StationsShell).');
  return scale;
}
