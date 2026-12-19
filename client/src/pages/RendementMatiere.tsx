import { useState } from 'react';
import { Plus, Trash2, Scale, Info } from 'lucide-react';

const inputClass =
  'w-full bg-[#F5F5F5] dark:bg-[#262626] border border-[#E5E7EB] dark:border-[#262626] rounded-lg px-3 py-2 text-sm text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500';
const labelClass = 'text-xs font-medium text-[#737373] dark:text-[#A3A3A3] mb-1 block';

interface Ingredient {
  id: number;
  nom: string;
  prixBrut: string;
  pertePct: string;
  portionG: string;
}

interface CalcResult {
  coutNetKg: number;
  coutPortion: number;
  prixVenteSuggere: number;
  coefficient: number;
  valid: boolean;
}

function calcIngredient(ing: Ingredient): CalcResult {
  const prixBrut = parseFloat(ing.prixBrut);
  const perte = parseFloat(ing.pertePct);
  const portion = parseFloat(ing.portionG);
  if (
    isNaN(prixBrut) || prixBrut <= 0 ||
    isNaN(perte) || perte < 0 || perte >= 100 ||
    isNaN(portion) || portion <= 0
  ) return { coutNetKg: 0, coutPortion: 0, prixVenteSuggere: 0, coefficient: 0, valid: false };

  const rendement = 1 - perte / 100;
  const coutNetKg = prixBrut / rendement;
  const coutPortion = (coutNetKg * portion) / 1000;
  const prixVenteSuggere = coutPortion / 0.30;
  const coefficient = prixVenteSuggere / coutPortion;

  return { coutNetKg, coutPortion, prixVenteSuggere, coefficient, valid: true };
}

function fmt(n: number, d = 2) {
  return n.toFixed(d).replace('.', ',');
}

let nextId = 3;

export default function RendementMatiere() {
  const [ingredients, setIngredients] = useState<Ingredient[]>([
    { id: 1, nom: 'Filet de cabillaud', prixBrut: '14', pertePct: '20', portionG: '180' },
    { id: 2, nom: 'Côte de veau', prixBrut: '22', pertePct: '15', portionG: '200' },
  ]);

  const setField = (id: number, key: keyof Ingredient) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setIngredients(prev => prev.map(i => i.id === id ? { ...i, [key]: e.target.value } : i));

  const addRow = () => {
    setIngredients(prev => [...prev, { id: nextId++, nom: '', prixBrut: '', pertePct: '', portionG: '' }]);
  };

  const removeRow = (id: number) => {
    setIngredients(prev => prev.filter(i => i.id !== id));
  };

  const results = ingredients.map(ing => ({ ing, calc: calcIngredient(ing) }));
  const anyValid = results.some(r => r.calc.valid);

  return (
    <div className="min-h-screen bg-[#F9FAFB] dark:bg-black p-4 md:p-8">
      <div className="max-w-4xl mx-auto space-y-6">

        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold font-satoshi text-[#111111] dark:text-white flex items-center gap-2">
            <Scale className="w-6 h-6 text-teal-600" />
            Rendement matière
          </h1>
          <p className="text-sm text-[#737373] dark:text-[#A3A3A3] mt-1">
            Calculez le coût net après perte à la coupe ou à la cuisson, le coût par portion et le coefficient de vente indicatif.
          </p>
        </div>

        {/* Table saisie */}
        <div className="bg-white dark:bg-[#0A0A0A]/50 border border-[#E5E7EB] dark:border-[#1A1A1A] rounded-2xl p-5 space-y-4">
          <h2 className="font-semibold text-sm font-satoshi text-[#111111] dark:text-white">Ingrédients</h2>

          <div className="space-y-3">
            {ingredients.map(ing => (
              <div key={ing.id} className="grid grid-cols-12 gap-2 items-end">
                <div className="col-span-12 sm:col-span-4">
                  {ing.id === ingredients[0].id && <label className={labelClass}>Ingrédient</label>}
                  <input
                    type="text"
                    value={ing.nom}
                    onChange={setField(ing.id, 'nom')}
                    placeholder="Filet de saumon"
                    className={inputClass}
                  />
                </div>
                <div className="col-span-4 sm:col-span-2">
                  {ing.id === ingredients[0].id && <label className={labelClass}>Prix brut (€/kg)</label>}
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={ing.prixBrut}
                    onChange={setField(ing.id, 'prixBrut')}
                    placeholder="14"
                    className={inputClass}
                  />
                </div>
                <div className="col-span-4 sm:col-span-2">
                  {ing.id === ingredients[0].id && <label className={labelClass}>Perte (%)</label>}
                  <input
                    type="number"
                    min="0"
                    max="99"
                    value={ing.pertePct}
                    onChange={setField(ing.id, 'pertePct')}
                    placeholder="20"
                    className={inputClass}
                  />
                </div>
                <div className="col-span-4 sm:col-span-2">
                  {ing.id === ingredients[0].id && <label className={labelClass}>Portion (g)</label>}
                  <input
                    type="number"
                    min="1"
                    value={ing.portionG}
                    onChange={setField(ing.id, 'portionG')}
                    placeholder="180"
                    className={inputClass}
                  />
                </div>
                <div className="col-span-12 sm:col-span-2 flex justify-end">
                  {ing.id === ingredients[0].id && <div className={labelClass}>&nbsp;</div>}
                  <button
                    onClick={() => removeRow(ing.id)}
                    disabled={ingredients.length <= 1}
                    className="p-2 rounded-lg text-[#737373] dark:text-[#A3A3A3] hover:text-red-500 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                    aria-label="Supprimer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <button
            onClick={addRow}
            className="flex items-center gap-1.5 text-sm text-teal-600 dark:text-teal-400 hover:text-teal-500 font-medium transition-colors"
          >
            <Plus className="w-4 h-4" />
            Ajouter un ingrédient
          </button>
        </div>

        {/* Résultats */}
        {anyValid && (
          <div className="bg-white dark:bg-[#0A0A0A]/50 border border-[#E5E7EB] dark:border-[#1A1A1A] rounded-2xl overflow-hidden">
            <div className="p-5 border-b border-[#E5E7EB] dark:border-[#1A1A1A]">
              <h2 className="font-semibold text-sm font-satoshi text-[#111111] dark:text-white">Résultats</h2>
            </div>
            {/* Téléphone : une carte par ingrédient */}
            <ul className="sm:hidden divide-y divide-[#E5E7EB] dark:divide-[#1A1A1A]">
              {results.filter(r => r.calc.valid).map(({ ing, calc }) => (
                <li key={ing.id} className="p-4">
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <p className="font-medium text-[#111111] dark:text-white truncate">{ing.nom || '—'}</p>
                    <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-[#F5F5F5] dark:bg-[#262626] text-[#111111] dark:text-white font-bold text-xs tabular-nums shrink-0">
                      ×{fmt(calc.coefficient, 2)}
                    </span>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                    <dt className="text-[#737373] dark:text-[#A3A3A3]">Coût net/kg</dt>
                    <dd className="text-right tabular-nums text-teal-600 dark:text-teal-400 font-semibold">{fmt(calc.coutNetKg)} €/kg</dd>
                    <dt className="text-[#737373] dark:text-[#A3A3A3]">Coût portion</dt>
                    <dd className="text-right tabular-nums text-[#111111] dark:text-white font-semibold">{fmt(calc.coutPortion)} €</dd>
                    <dt className="text-[#737373] dark:text-[#A3A3A3]">PV indicatif (food cost 30 %)</dt>
                    <dd className="text-right tabular-nums text-emerald-600 dark:text-emerald-400 font-bold">{fmt(calc.prixVenteSuggere)} €</dd>
                    <dt className="text-[#737373] dark:text-[#A3A3A3]">Coeff. conseillé</dt>
                    <dd className="text-right tabular-nums text-[#111111] dark:text-white font-bold">×{fmt(calc.coefficient, 2)}</dd>
                  </dl>
                </li>
              ))}
            </ul>
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-sm tabular-nums">
                <thead className="bg-[#F5F5F5] dark:bg-[#1A1A1A]">
                  <tr>
                    {(['Ingrédient', 'Coût net/kg', 'Coût portion', 'PV indicatif (food cost 30 %)', 'Coeff. conseillé'] as const).map((h: string) => (
                      <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-[#737373] dark:text-[#A3A3A3]">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB] dark:divide-[#1A1A1A]">
                  {results.filter(r => r.calc.valid).map(({ ing, calc }) => (
                    <tr key={ing.id} className="hover:bg-[#F9FAFB] dark:hover:bg-[#111111] transition-colors">
                      <td className="px-4 py-3 font-medium text-[#111111] dark:text-white">{ing.nom || '—'}</td>
                      <td className="px-4 py-3 text-teal-600 dark:text-teal-400 font-semibold">{fmt(calc.coutNetKg)} €/kg</td>
                      <td className="px-4 py-3 text-[#111111] dark:text-white font-semibold">{fmt(calc.coutPortion)} €</td>
                      <td className="px-4 py-3 text-emerald-600 dark:text-emerald-400 font-bold">{fmt(calc.prixVenteSuggere)} €</td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-[#F5F5F5] dark:bg-[#262626] text-[#111111] dark:text-white font-bold text-xs">
                          ×{fmt(calc.coefficient, 2)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Info */}
        <div className="bg-white dark:bg-[#0A0A0A]/50 border border-[#E5E7EB] dark:border-[#1A1A1A] rounded-2xl p-5">
          <div className="flex items-start gap-2 mb-3">
            <Info className="w-4 h-4 text-teal-600 mt-0.5 flex-shrink-0" />
            <h2 className="font-semibold text-sm font-satoshi text-[#111111] dark:text-white">Fourchettes de perte indicatives</h2>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            {([
              { cat: 'Viandes', val: '10–30 %' },
              { cat: 'Poissons entiers', val: '40–60 %' },
              { cat: 'Légumes racines', val: '15–25 %' },
              { cat: 'Salades / herbes', val: '20–35 %' },
            ] as { cat: string; val: string }[]).map(({ cat, val }) => (
              <div key={cat} className="bg-[#F5F5F5] dark:bg-[#262626] rounded-xl p-3">
                <div className="font-semibold text-[#111111] dark:text-white">{cat}</div>
                <div className="text-[#737373] dark:text-[#A3A3A3] mt-0.5">{val}</div>
              </div>
            ))}
          </div>
          <p className="text-xs text-[#737373] dark:text-[#A3A3A3] mt-3">
            Le prix de vente indicatif est calculé à 30 % de food cost. Ajustez selon votre cible réelle.
          </p>
        </div>

      </div>
    </div>
  );
}
