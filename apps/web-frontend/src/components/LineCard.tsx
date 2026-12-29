import Link from 'next/link';
import { ArrowUpRight, Radio } from 'lucide-react';

import { LINE_TYPE_LABELS } from '@/lib/format';
import type { Line } from '@/lib/types';

export default function LineCard({
  line,
  vehicleCount = 0,
}: {
  line: Line;
  vehicleCount?: number;
}) {
  return (
    <Link
      href={`/lines/${line.id}`}
      className="card group flex flex-col gap-3 p-5 transition hover:-translate-y-0.5 hover:shadow-lg"
    >
      <div className="flex items-start justify-between gap-3">
        <span
          className="grid h-11 min-w-11 place-items-center rounded-xl px-2 text-lg font-extrabold text-white shadow-sm"
          style={{ backgroundColor: line.color }}
        >
          {line.code}
        </span>
        <div className="flex flex-col items-end gap-1">
          {vehicleCount > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-mint/15 px-2.5 py-1 text-xs font-bold text-emerald-700">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-mint" />
              {vehicleCount} bus en direct
            </span>
          ) : (
            <span className="rounded-full bg-ink/5 px-2.5 py-1 text-xs font-medium text-ink-soft">
              Aucun bus partagé
            </span>
          )}
          <span className="text-[11px] font-medium text-ink-soft">
            {LINE_TYPE_LABELS[line.type] ?? line.type}
          </span>
        </div>
      </div>

      <div>
        <h3 className="font-bold text-ink group-hover:text-ocean">{line.nameFr}</h3>
        <p className="mt-0.5 text-xs text-ink-soft">
          {line.directions[0]?.stops.length ?? 0} arrêts · {line.governorate?.nameFr ?? 'Mahdia'}
        </p>
      </div>

      <div className="flex items-center justify-between border-t border-ink/5 pt-3 text-xs font-semibold text-ocean">
        <span className="inline-flex items-center gap-1">
          <Radio size={14} />
          Voir la ligne en direct
        </span>
        <ArrowUpRight
          size={15}
          className="transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
        />
      </div>
    </Link>
  );
}
