/**
 * Sélecteur segmenté « Inventaire | Recettes » en tête des deux stations (2026-12-19).
 * L'inventaire (entrées/sorties de stock) et la pesée de recette sont deux métiers séparés.
 */
import { NavLink } from 'react-router-dom';
import { Package, ChefHat } from 'lucide-react';

const SEGMENTS = [
  { to: '/station', label: 'Inventaire', icon: Package },
  { to: '/station-recettes', label: 'Recettes', icon: ChefHat },
];

export default function StationSwitch({ className = '' }: { className?: string }) {
  return (
    <nav aria-label="Choisir la station" className={`grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[#F5F5F5] dark:bg-[#171717] border border-[#E5E7EB] dark:border-[#262626] ${className}`}>
      {SEGMENTS.map(s => (
        <NavLink
          key={s.to}
          to={s.to}
          end
          className={({ isActive }) => `flex items-center justify-center gap-2 px-4 min-h-[56px] rounded-xl text-base font-bold transition-colors active:scale-95 ${
            isActive
              ? 'bg-[#111111] dark:bg-white text-white dark:text-[#111111] shadow-sm'
              : 'text-[#525252] dark:text-[#A3A3A3] hover:bg-white dark:hover:bg-black'
          }`}
        >
          <s.icon className="w-5 h-5 shrink-0" aria-hidden="true" />
          {s.label}
        </NavLink>
      ))}
    </nav>
  );
}
