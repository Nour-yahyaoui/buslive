import { distanceMeters, type GeoPoint } from './geo';
import { etaMinutes, progressMinutes, projectOnRoute, stopMilestones } from './route';

/** Point situé à « ratio » du segment [a, b]. */
function between(a: GeoPoint, b: GeoPoint, ratio: number): GeoPoint {
  return {
    latitude: a.latitude + (b.latitude - a.latitude) * ratio,
    longitude: a.longitude + (b.longitude - a.longitude) * ratio,
  };
}

// Tracé de démonstration de la ligne 10 : gare de Mahdia → Rejiche → Ksour Essef (station).
const gare = { latitude: 35.4978, longitude: 11.0473 };
const rejiche = { latitude: 35.4705, longitude: 11.0336 };
const station = { latitude: 35.4207, longitude: 10.9889 };
const shape = [gare, rejiche, station];
const stops = [
  { ...gare, minutesFromStart: 0 },
  { ...rejiche, minutesFromStart: 12 },
  { ...station, minutesFromStart: 27 },
];

describe('projectOnRoute', () => {
  it('donne 0 m du tracé et la bonne distance parcourue pour un point sur le tracé', () => {
    const middle = between(gare, rejiche, 0.5);
    const projection = projectOnRoute(middle, shape);
    expect(projection.distanceToRouteMeters).toBeLessThan(1);
    expect(projection.distanceAlongMeters).toBeCloseTo(distanceMeters(gare, rejiche) / 2, -1);
  });

  it('mesure l’écart d’un point à côté du tracé', () => {
    // ~200 m à l'est du milieu du premier segment.
    const middle = between(gare, rejiche, 0.5);
    const offRoute = { latitude: middle.latitude, longitude: middle.longitude + 0.0022 };
    const { distanceToRouteMeters } = projectOnRoute(offRoute, shape);
    expect(distanceToRouteMeters).toBeGreaterThan(150);
    expect(distanceToRouteMeters).toBeLessThan(250);
  });

  it('cumule les segments : un point sur le 2e segment est plus loin que tout le 1er', () => {
    const onSecond = between(rejiche, station, 0.25);
    expect(projectOnRoute(onSecond, shape).distanceAlongMeters).toBeGreaterThan(
      distanceMeters(gare, rejiche),
    );
  });
});

/**
 * Aller-retour par la même rue : 1 000 m vers l'est, 10 m vers le nord, puis
 * 1 000 m vers l'ouest (voie du retour décalée de 10 m). Longueur : ~2 010 m.
 */
const METERS_PER_DEGREE_LAT = 111_320;
const origin = { latitude: 35.5, longitude: 11.05 };
const metersPerDegreeLng = METERS_PER_DEGREE_LAT * Math.cos((origin.latitude * Math.PI) / 180);
/** Point à « east » m à l'est et « north » m au nord de l'origine. */
const at = (east: number, north: number): GeoPoint => ({
  latitude: origin.latitude + north / METERS_PER_DEGREE_LAT,
  longitude: origin.longitude + east / metersPerDegreeLng,
});
const outAndBack = [at(0, 0), at(1000, 0), at(1000, 10), at(0, 10)];
/** Bus du RETOUR à 100 m de l'origine, mais GPS décalé de 7 m : plus près de la voie de l'aller. */
const returnBusNearStart = at(100, 3);

describe('projectOnRoute avec une fenêtre (aller-retour, boucle)', () => {
  it('sans fenêtre : le point est rattaché à l’aller (~100 m), d’où le saut', () => {
    expect(projectOnRoute(returnBusNearStart, outAndBack).distanceAlongMeters).toBeLessThan(150);
  });

  it('fenêtre autour de 1 900 m : le point reste sur le retour (≥ 1 900 m)', () => {
    const projection = projectOnRoute(returnBusNearStart, outAndBack, {
      fromMeters: 1880,
      toMeters: 2100,
    });
    expect(projection.distanceAlongMeters).toBeGreaterThanOrEqual(1900);
    expect(projection.distanceAlongMeters).toBeLessThan(1920);
    expect(projection.distanceToRouteMeters).toBeCloseTo(7, 0);
  });

  it('un segment à cheval sur la fenêtre : le point projeté reste DANS la fenêtre', () => {
    // L'aller (un seul segment, 0 → 1 000 m) déborde dans la fenêtre 900 → 1 500 m.
    const projection = projectOnRoute(returnBusNearStart, outAndBack, {
      fromMeters: 900,
      toMeters: 1500,
    });
    expect(projection.distanceAlongMeters).toBeGreaterThanOrEqual(900);
    expect(projection.distanceAlongMeters).toBeLessThanOrEqual(1500);
    // Le plus proche dans la fenêtre est loin : la position sera jugée hors du tracé.
    expect(projection.distanceToRouteMeters).toBeGreaterThan(300);
  });

  it('aucun segment dans la fenêtre : distance infinie', () => {
    const projection = projectOnRoute(returnBusNearStart, outAndBack, {
      fromMeters: 5000,
      toMeters: 6000,
    });
    expect(projection.distanceToRouteMeters).toBe(Infinity);
  });

  it('stopMilestones : sur une boucle, chaque arrêt est cherché après le précédent', () => {
    const milestones = stopMilestones(outAndBack, [
      { ...at(0, 0), minutesFromStart: 0 },
      { ...at(1000, 5), minutesFromStart: 10 },
      { ...returnBusNearStart, minutesFromStart: 19 },
    ]);
    const distances = milestones.map((m) => m.distanceAlongMeters);
    expect(distances[2]).toBeGreaterThan(1900); // et non ~100 m (voie de l'aller)
    expect([...distances].sort((a, b) => a - b)).toEqual(distances);
  });
});

describe('progressMinutes / etaMinutes', () => {
  const milestones = stopMilestones(shape, stops);

  it('interpole les minutes entre deux arrêts', () => {
    const halfway = projectOnRoute(between(rejiche, station, 0.5), shape).distanceAlongMeters;
    expect(progressMinutes(halfway, milestones)).toBeCloseTo(19.5, 0);
  });

  it('reste borné au premier et au dernier arrêt', () => {
    expect(progressMinutes(-100, milestones)).toBe(0);
    expect(progressMinutes(1e9, milestones)).toBe(27);
  });

  it('calcule le temps d’arrivée à un arrêt devant, null pour un arrêt dépassé', () => {
    expect(etaMinutes(19.5, 27)).toBe(8);
    expect(etaMinutes(19.5, 12)).toBeNull();
    expect(etaMinutes(26.8, 27)).toBe(0);
  });
});

describe('projectOnRoute : préférence pour le début du parcours (première position)', () => {
  it('départ et arrivée au même endroit : le point le plus proche est l’arrivée…', () => {
    // 6 m du départ, 4 m de l'arrivée (voie du retour).
    expect(projectOnRoute(at(5, 6), outAndBack).distanceAlongMeters).toBeGreaterThan(2000);
  });

  it('… mais avec une préférence de 20 m, c’est le départ qui est retenu', () => {
    const projection = projectOnRoute(at(5, 6), outAndBack, undefined, 20);
    expect(projection.distanceAlongMeters).toBeLessThan(10);
    expect(projection.distanceToRouteMeters).toBeCloseTo(6, 0);
  });

  it('un point plus tôt sur le parcours mais plus de 20 m plus loin n’est pas retenu', () => {
    // Boucle large : voie du retour à 50 m de celle de l'aller.
    const wide = [at(0, 0), at(1000, 0), at(1000, 50), at(0, 50)];
    const projection = projectOnRoute(at(100, 50), wide, undefined, 20);
    expect(projection.distanceAlongMeters).toBeGreaterThan(1900); // le retour, à 0 m
    expect(projection.distanceToRouteMeters).toBeLessThan(1);
  });
});
