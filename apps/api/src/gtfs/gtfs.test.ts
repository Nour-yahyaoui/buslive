import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { parseCsv, readTable } from './csv';
import { findLineConflicts } from './gtfs-apply';
import { buildImportPlan, GtfsError, gtfsTimeToMinutes } from './gtfs-plan';

/** Le petit réseau de test (test/fixtures/gtfs-mini), lu depuis le disque. */
function fixture(): Record<string, string> {
  const folder = path.join(process.cwd(), 'test', 'fixtures', 'gtfs-mini');
  return Object.fromEntries(
    readdirSync(folder).map((name) => [name, readFileSync(path.join(folder, name), 'utf8')]),
  );
}

const options = { prefix: 'srt-', lineType: 'URBAN' as const };

describe('CSV', () => {
  it('gère les guillemets, les virgules dans un champ, le BOM et les fins de ligne Windows', () => {
    expect(parseCsv('﻿a,b\r\n"x, y","il dit ""bonjour"""\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'il dit "bonjour"'],
    ]);
    expect(readTable('id,nom\n1, Hiboun \n')).toEqual([{ id: '1', nom: 'Hiboun' }]);
  });
});

describe('gtfsTimeToMinutes', () => {
  it('accepte les heures après minuit (GTFS)', () => {
    expect(gtfsTimeToMinutes('07:30:00')).toBe(450);
    expect(gtfsTimeToMinutes('24:30:00')).toBe(1470);
    expect(gtfsTimeToMinutes('7h30')).toBeNull();
  });
});

describe('buildImportPlan', () => {
  const plan = buildImportPlan(fixture(), options);
  const line = plan.lines[0]!;
  const outbound = line.directions.find((d) => d.direction === 'OUTBOUND')!;
  const inbound = line.directions.find((d) => d.direction === 'INBOUND')!;

  it('garde le préfixe des codes (utilisé pour reconnaître les lignes déjà importées)', () => {
    expect(plan.prefix).toBe('srt-');
  });

  it('importe la ligne, avec son nom arabe et sa couleur', () => {
    expect(line).toMatchObject({
      code: 'G1',
      nameFr: 'Hiboun – Skanes',
      nameAr: 'هيبون – السقانص',
      color: '#FFC52E',
      operatorCode: 'srt-srt',
    });
  });

  it('retient le parcours le plus fréquent, avec des temps de trajet médians', () => {
    expect(outbound.stops).toEqual([
      { stopCode: 'srt-A', minutesFromStart: 0 },
      { stopCode: 'srt-B', minutesFromStart: 9 },
      { stopCode: 'srt-C', minutesFromStart: 20 },
    ]);
    expect(plan.warnings.join(' ')).toContain('1 course(s) avec un autre parcours');
  });

  it('garde les départs, y compris après minuit', () => {
    expect(outbound.departures).toEqual([
      { calendarCode: 'srt-SEM', departureMinutes: 420 },
      { calendarCode: 'srt-SEM', departureMinutes: 480 },
      { calendarCode: 'srt-SEM', departureMinutes: 1470 },
    ]);
    expect(inbound.departures).toEqual([{ calendarCode: 'srt-WE', departureMinutes: 600 }]);
  });

  it('suit la convention « vers … » et reprend le tracé de shapes.txt', () => {
    expect(outbound).toMatchObject({ headsignFr: 'vers Skanes', headsignAr: 'نحو السقانص' });
    expect(outbound.shape).toHaveLength(4);
    expect(inbound.shape).toBeNull();
  });

  it('ignore les gares et les arrêts jamais desservis', () => {
    expect(plan.stops.map((s) => s.code).sort()).toEqual(['srt-A', 'srt-B', 'srt-C']);
    expect(plan.stops.find((s) => s.code === 'srt-B')).toMatchObject({
      nameFr: 'Zone touristique, hôtels',
      nameAr: 'المنطقة السياحية',
    });
  });

  it('refuse un flux incohérent, avec la liste des problèmes', () => {
    const files = fixture();
    files['stop_times.txt'] += 'T1,07:30:00,07:30:00,INCONNU,4\n';
    files['stops.txt'] += 'Z,Paris,48.85,2.35,\n';
    expect(() => buildImportPlan(files, options)).toThrow(GtfsError);
    try {
      buildImportPlan(files, options);
    } catch (error) {
      const problems = (error as GtfsError).problems.join(' ');
      expect(problems).toContain('arrêt inconnu INCONNU');
      expect(problems).toContain('hors de Tunisie');
    }
    const { 'calendar.txt': _removed, ...withoutCalendar } = fixture();
    expect(() => buildImportPlan(withoutCalendar, options)).toThrow(/calendar\.txt/);
  });

  /** Problèmes signalés par un flux refusé (échoue si le flux est accepté). */
  function problemsOf(files: Record<string, string>): string {
    try {
      buildImportPlan(files, options);
    } catch (error) {
      expect(error).toBeInstanceOf(GtfsError);
      return (error as GtfsError).problems.join(' | ');
    }
    throw new Error('flux accepté alors qu’il devait être refusé');
  }

  it('refuse deux lignes avec le même route_short_name (la seconde écraserait la première)', () => {
    const files = fixture();
    files['routes.txt'] += 'R2,srt,G1,Autre ligne,3,\n';
    expect(problemsOf(files)).toContain(
      'routes.txt : route_short_name « G1 » en double (lignes R1 et R2)',
    );
  });

  it('refuse un point de tracé invalide : latitude « abc »', () => {
    const files = fixture();
    files['shapes.txt'] += 'SH1,abc,11.0300,5\n';
    expect(problemsOf(files)).toContain('shapes.txt : point invalide (tracé SH1, séquence 5)');
  });

  it('refuse un point de tracé hors de Tunisie, sans tracé ou sans séquence', () => {
    for (const row of [
      'SH1,48.85,2.35,5',
      ',35.5300,11.0300,5',
      'SH1,35.5300,11.0300,',
      'SH1,35.5300,11.0300,2.5',
    ]) {
      const files = fixture();
      files['shapes.txt'] += `${row}\n`;
      expect(problemsOf(files)).toContain('shapes.txt : point invalide');
    }
  });

  it('un tracé de moins de 2 points est remplacé par des lignes droites (avertissement)', () => {
    const files = fixture();
    files['trips.txt'] = files['trips.txt']!.replaceAll(',SH1', ',SH2');
    files['shapes.txt'] += 'SH2,35.5040,11.0610,1\n';
    const result = buildImportPlan(files, options);
    const direction = result.lines[0]!.directions.find((d) => d.direction === 'OUTBOUND')!;
    expect(direction.shape).toBeNull();
    expect(result.warnings.join(' ')).toContain('tracé SH2 : moins de 2 points');
  });
});

describe('findLineConflicts (lignes existantes qu’un import remplacerait)', () => {
  const line = (code: string, stopCodes: string[]) => ({ code, stopCodes });

  it('une ligne importée avec le même préfixe (tous ses arrêts) peut être mise à jour', () => {
    expect(findLineConflicts([line('10', ['MAH-1', 'MAH-2'])], 'MAH-')).toEqual([]);
  });

  it('une ligne venue d’ailleurs (autres arrêts, ou en partie) est un conflit', () => {
    expect(
      findLineConflicts(
        [
          line('10', ['rejiche-centre', 'ksour-essef-centre']), // saisie ou seed
          line('12', ['MAH-1', 'gare-mahdia']), // parcours modifié depuis
          line('14', ['SFX-1', 'SFX-2']), // autre réseau
        ],
        'MAH-',
      ),
    ).toEqual(['10', '12', '14']);
  });

  it('une ligne sans aucun arrêt est un conflit (rien ne prouve son origine)', () => {
    expect(findLineConflicts([line('10', [])], 'MAH-')).toEqual(['10']);
  });

  it('sans préfixe, toute ligne existante est un conflit', () => {
    expect(findLineConflicts([line('10', ['A', 'B'])], '')).toEqual(['10']);
  });
});
