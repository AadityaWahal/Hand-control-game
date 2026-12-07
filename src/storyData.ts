import { StoryChapter } from './types';

export const STORY_CHAPTERS: StoryChapter[] = [
  {
    chapter: 1,
    title: 'Orbital Outpost',
    sector: 'Sector 1 · Outer Relay',
    waveStart: 1,
    commander: 'Cmdr. Aria Voss',
    briefing:
      'Vespera scouts have breached the lunar perimeter. Lift your index finger slightly up to fire both twin cannons and hold the relay.',
    objective: 'Clear the scout vanguard',
    accentColor: '#38bdf8',
    bgTint: 'rgba(14, 116, 144, 0.14)'
  },
  {
    chapter: 2,
    title: 'Debris Belt Ambush',
    sector: 'Sector 2 · Kepler Drift',
    waveStart: 3,
    commander: 'Cmdr. Aria Voss',
    briefing:
      'Armored raiders are flanking through the drift. Hold Open Palm to collect energy, then close your fist to blast them apart.',
    objective: 'Break the flanker blockade',
    accentColor: '#f59e0b',
    bgTint: 'rgba(180, 83, 9, 0.13)'
  },
  {
    chapter: 3,
    title: 'Vanguard Carrier',
    sector: 'Sector 3 · Ion Rift',
    waveStart: 5,
    commander: 'Cmdr. Aria Voss',
    briefing:
      'A Vespera Carrier just dropped out of warp! Raise both hands together to fire the Two-Hand Beam Gun and melt its armor.',
    objective: 'Destroy the Vespera Carrier',
    accentColor: '#a855f7',
    bgTint: 'rgba(107, 33, 168, 0.14)',
    bossName: 'Vespera Vanguard Carrier'
  },
  {
    chapter: 4,
    title: 'Eclipse Siege',
    sector: 'Sector 4 · Aegis Wall',
    waveStart: 7,
    commander: 'Cmdr. Aria Voss',
    briefing:
      'Interceptor squadrons are diving fast. Use 2-Finger Peace for 3-Way Spread, or charge with Open Palm and detonate with a Closed Fist.',
    objective: 'Survive the eclipse assault',
    accentColor: '#fb7185',
    bgTint: 'rgba(159, 18, 57, 0.14)'
  },
  {
    chapter: 5,
    title: 'The Sovereign Core',
    sector: 'Sector 5 · Horizon Zenith',
    waveStart: 9,
    commander: 'Cmdr. Aria Voss',
    briefing:
      'Dreadnought Sovereign has locked onto Earth. Focus your Two-Hand Beam Gun straight into its core and finish the siege!',
    objective: 'Defeat Dreadnought Sovereign',
    accentColor: '#34d399',
    bgTint: 'rgba(6, 95, 70, 0.15)',
    bossName: 'Dreadnought Sovereign'
  }
];

export function getChapterForWave(wave: number): StoryChapter {
  let current = STORY_CHAPTERS[0];
  for (const ch of STORY_CHAPTERS) {
    if (wave >= ch.waveStart) {
      current = ch;
    }
  }
  return current;
}
