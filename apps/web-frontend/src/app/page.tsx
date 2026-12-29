'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Bus, Radio, Search, ShieldAlert, Users } from 'lucide-react';

import LineCard from '@/components/LineCard';
import MapPanel, { type MapRoute, type MapStop, type MapVehicle } from '@/components/MapPanel';
import Notice from '@/components/Notice';
import ReportCard from '@/components/ReportCard';
import { api } from '@/lib/api';
import { DEMO_LINES, DEMO_STOPS } from '@/lib/demo-data';
import type { Line, Report } from '@/lib/types';

// Alias local pour éviter tout import circulaire.
type VehicleCounts = Record<string, number>;

export default function HomePage() {
  const [lines, setLines] = useState<Line[]>(DEMO_LINES);
  const [stops, setStops] = useState(DEMO_STOPS);
  const [offline, setOffline] = useState(false);
  const [counts, setCounts] = useState<VehicleCounts>({});
  const [vehicles, setVehicles] = useState<MapVehicle[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [search, setSearch] = useState('');
  const [health, setHealth] = useState<{ database: boolean } | null>(null);

  // Chargement initial du réseau, avec repli explicite sur l'aperçu hors ligne.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [apiLines, apiStops, apiHealth] = await Promise.all([
          api.lines(),
          api.stops(),
          api.healthLive().catch(() => null),
        ]);
        if (!active) return;
        if (apiLines.length > 0) setLines(apiLines);
        if (apiStops.length > 0) setStops(apiStops);
        setHealth(apiHealth);
        setOffline(false);
      } catch {
        if (active) setOffline(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Rafraîchissement périodique des bus en direct et des signalements.
  useEffect(() => {
    let active = true;
    const loadLive = async () => {
      const results = await Promise.allSettled(lines.map((line) => api.vehicles(line.id)));
      if (!active) return;
      const nextCounts: VehicleCounts = {};
      const nextVehicles: MapVehicle[] = [];
      results.forEach((res, i) => {
        if (res.status === 'fulfilled') {
          const line = lines[i];
          nextCounts[line.id] = res.value.vehicles.length;
          for (const v of res.value.vehicles) {
            nextVehicles.push({
              id: v.id,
              latitude: v.latitude,
              longitude: v.longitude,
              color: line.color,
              label: `Ligne ${line.code}`,
              sharers: v.sharers,
            });
          }
        }
      });
      setCounts(nextCounts);
      setVehicles(nextVehicles);
    };
    const loadReports = async () => {
      try {
        const list = await api.reports();
        if (active) setReports(list);
      } catch {
        // Silencieux : les signalements sont secondaires sur l'accueil.
      }
    };
    void loadLive();
    void loadReports();
    const timer = setInterval(() => {
      void loadLive();
      void loadReports();
    }, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [lines]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return lines;
    return lines.filter(
      (l) =>
        l.code.toLowerCase().includes(q) ||
        l.nameFr.toLowerCase().includes(q) ||
        l.governorate?.nameFr.toLowerCase().includes(q),
    );
  }, [lines, search]);

  const totalLive = Object.values(counts).reduce((a, b) => a + b, 0);
  const routes: MapRoute[] = useMemo(
    () =>
      lines.flatMap((line) =>
        line.directions
          .filter((d) => d.direction === 'OUTBOUND')
          .map((d) => ({
            id: d.id,
            color: line.color,
            coordinates: d.shape?.coordinates ?? [],
            opacity: 0.75,
          })),
      ),
    [lines],
  );
  const mapStops: MapStop[] = useMemo(
    () =>
      stops.map((s) => ({
        id: s.id,
        name: s.nameFr,
        latitude: s.latitude,
        longitude: s.longitude,
      })),
    [stops],
  );

  return (
    <div>
      {/* Héros */}
      <section className="relative overflow-hidden bg-gradient-to-br from-ink via-[#103655] to-ocean text-white">
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-white/5 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 left-1/3 h-80 w-80 rounded-full bg-sun/10 blur-3xl" />
        <div className="relative mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-semibold">
            <span className="h-2 w-2 animate-pulse rounded-full bg-mint" />
            Mahdia · Ksour Essef · Salt
          </div>
          <h1 className="mt-5 max-w-2xl text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">
            Savoir où est son bus, <span className="text-amber-300">grâce aux passagers</span>.
          </h1>
          <p className="mt-4 max-w-xl text-base leading-relaxed text-white/80 sm:text-lg">
            Un passager dans le bus partage sa position : elle devient la position du bus pour tout
            le monde. Retards, bus pleins, pannes : la communauté prévient en un geste.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/share" className="btn-primary bg-sun text-ink hover:bg-amber-400">
              <Radio size={18} /> Je suis dans le bus
            </Link>
            <Link
              href="/reports"
              className="inline-flex items-center gap-2 rounded-[0.85rem] border border-white/30 bg-white/10 px-5 py-3 font-semibold text-white hover:bg-white/20"
            >
              <ShieldAlert size={18} /> Signaler un problème
            </Link>
          </div>

          <div className="mt-10 grid max-w-2xl grid-cols-3 gap-4 border-t border-white/15 pt-6">
            <div>
              <div className="text-2xl font-extrabold">{lines.length}</div>
              <div className="text-xs text-white/70">lignes suivies</div>
            </div>
            <div>
              <div className="text-2xl font-extrabold">{stops.length}</div>
              <div className="text-xs text-white/70">arrêts référencés</div>
            </div>
            <div>
              <div className="flex items-center gap-2 text-2xl font-extrabold">
                {totalLive}
                {totalLive > 0 ? (
                  <span className="h-2 w-2 animate-pulse rounded-full bg-mint" />
                ) : null}
              </div>
              <div className="text-xs text-white/70">bus en direct</div>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-6xl space-y-10 px-4 py-10 sm:px-6">
        {offline ? (
          <Notice tone="offline">
            <strong>Aperçu hors ligne.</strong> Le backend n&apos;est pas joignable : les lignes et
            tracés ci-dessous sont le jeu de démonstration de Mahdia/Ksour Essef. Aucun bus ni
            signalement en direct n&apos;est simulé. Démarrez l&apos;API et la base pour activer le
            suivi temps réel.
          </Notice>
        ) : health && !health.database ? (
          <Notice tone="warning">
            L&apos;API répond mais la base de données est indisponible.
          </Notice>
        ) : null}

        {/* Carte d'ensemble */}
        <section>
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-2xl font-extrabold text-ink">Le réseau en un coup d&apos;œil</h2>
              <p className="text-sm text-ink-soft">
                Tracés des lignes et bus actuellement partagés
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-ink-soft shadow-sm">
              <Bus size={14} className="text-ocean" /> {totalLive} bus actif
              {totalLive > 1 ? 's' : ''}
            </span>
          </div>
          <div className="card overflow-hidden p-1.5">
            <div className="h-[380px] overflow-hidden rounded-[0.9rem]">
              <MapPanel routes={routes} stops={mapStops} vehicles={vehicles} />
            </div>
          </div>
        </section>

        {/* Lignes */}
        <section>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-2xl font-extrabold text-ink">Lignes et horaires</h2>
              <p className="text-sm text-ink-soft">
                Choisissez une ligne pour voir son tracé, ses arrêts et ses bus
              </p>
            </div>
            <label className="relative w-full sm:w-72">
              <Search
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-soft"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher une ligne…"
                className="input pl-9"
              />
            </label>
          </div>

          {filtered.length === 0 ? (
            <p className="card p-8 text-center text-sm text-ink-soft">
              Aucune ligne ne correspond à « {search} ».
            </p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {filtered.map((line) => (
                <LineCard key={line.id} line={line} vehicleCount={counts[line.id] ?? 0} />
              ))}
            </div>
          )}
        </section>

        {/* Signalements récents */}
        <section>
          <div className="mb-4 flex items-end justify-between gap-2">
            <div>
              <h2 className="text-2xl font-extrabold text-ink">Signalements récents</h2>
              <p className="text-sm text-ink-soft">
                Confirmez ou infirmez les alertes de la communauté
              </p>
            </div>
            <Link
              href="/reports"
              className="inline-flex items-center gap-1 text-sm font-semibold text-ocean hover:underline"
            >
              Tout voir <ArrowRight size={15} />
            </Link>
          </div>
          {reports.length === 0 ? (
            <div className="card flex flex-col items-center gap-2 p-8 text-center">
              <Users size={28} className="text-ocean/60" />
              <p className="font-semibold text-ink">Aucun signalement actif pour le moment</p>
              <p className="text-sm text-ink-soft">
                Un bus n&apos;est pas venu ? Prévenez les autres passagers.
              </p>
              <Link href="/reports" className="btn-primary mt-2">
                Faire un signalement
              </Link>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {reports.slice(0, 4).map((report) => (
                <ReportCard
                  key={report.id}
                  report={report}
                  lineName={lines.find((l) => l.id === report.lineId)?.nameFr}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
