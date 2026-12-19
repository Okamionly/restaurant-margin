/**
 * Route parente des deux stations de pesée (2026-12-19) : /station (Inventaire) et
 * /station-recettes (Recettes). Elle reste montée quand on passe de l'une à l'autre,
 * donc la balance Bluetooth (ScaleProvider) n'est jamais ré-appairée.
 */
import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { ScaleProvider } from '../../hooks/useStationScale';

export default function StationsShell() {
  return (
    <ScaleProvider>
      <Suspense fallback={<div className="min-h-screen bg-white dark:bg-black flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin text-teal-500" /></div>}>
        <Outlet />
      </Suspense>
    </ScaleProvider>
  );
}
