import { StoryChapter } from './types';

export const CAMPAIGN_TOTAL_WAVES = 9;

export const STORY_CHAPTERS: StoryChapter[] = [
  {
    chapter: 1,
    totalChapters: 5,
    title: 'Orbital Outpost',
    sector: 'Sector 1 · Outer Relay',
    waveStart: 1,
    commander: 'Cmdr. Aria Voss',
    briefing:
      'Vespera scouts have breached the outer relay. Point your index finger up to steer and fire both twin cannons — hold the line.',
    objective: 'Clear the scout vanguard (Waves 1–2)',
    accentColor: '#38bdf8',
    bgTint: 'rgba(14, 116, 144, 0.14)'
  },
  {
    chapter: 2,
    totalChapters: 5,
    title: 'Debris Belt Ambush',
    sector: 'Sector 2 · Kepler Drift',
    waveStart: 3,
    commander: 'Cmdr. Aria Voss',
    briefing:
      'Armored raiders are pushing through the drift. Hold Open Palm to collect energy to 100%, then snap into a Closed Fist to unleash the Hyper-Bomb wave.',
    objective: 'Break the flanker blockade (Waves 3–4)',
    accentColor: '#f59e0b',
    bgTint: 'rgba(180, 83, 9, 0.13)'
  },
  {
    chapter: 3,
    totalChapters: 5,
    title: 'Vanguard Carrier',
    sector: 'Sector 3 · Ion Rift',
    waveStart: 5,
    commander: 'Cmdr. Aria Voss',
    briefing:
      'A Vespera Carrier just dropped out of warp! Charge your Hyper-Bomb with Open Palm and snap your fist closed to wipe out its escorts.',
    objective: 'Destroy the Vespera Carrier (Waves 5–6)',
    accentColor: '#a855f7',
    bgTint: 'rgba(107, 33, 168, 0.14)',
    bossName: 'Vespera Vanguard Carrier'
  },
  {
    chapter: 4,
    totalChapters: 5,
    title: 'Eclipse Siege',
    sector: 'Sector 4 · Aegis Wall',
    waveStart: 7,
    commander: 'Cmdr. Aria Voss',
    briefing:
      'Interceptor squadrons are diving fast on the defense grid. Time your Open Palm → Closed Fist shockwaves to shatter entire formations.',
    objective: 'Hold the Aegis Wall (Waves 7–8)',
    accentColor: '#fb7185',
    bgTint: 'rgba(159, 18, 57, 0.14)'
  },
  {
    chapter: 5,
    totalChapters: 5,
    title: 'The Sovereign Core',
    sector: 'Sector 5 · Horizon Zenith',
    waveStart: 9,
    commander: 'Cmdr. Aria Voss',
    briefing:
      'Dreadnought Sovereign has locked onto Earth. Combine steady twin-cannon salvos with full Hyper-Bomb waves to destroy its core!',
    objective: 'Defeat Dreadnought Sovereign (Final Wave 9)',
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
