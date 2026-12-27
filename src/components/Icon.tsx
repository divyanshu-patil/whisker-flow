const PATHS = {
  back: 'M14 5l-7 7 7 7',
  media: 'M4 5h7v6H4zM13 5h7v6h-7zM4 13h7v6H4zM13 13h7v6h-7z', sliders: 'M5 4v16M12 4v16M19 4v16M3 9h4M10 15h4M17 8h4',
  undo: 'M9 7L4 12l5 5M4 12h10a6 6 0 016 6', redo: 'M15 7l5 5-5 5M20 12H10a6 6 0 00-6 6',
  edit: 'M3 6h18M3 12h11M3 18h15M17 10v4', deliver: 'M12 3v11M7 10l5 5 5-5M4 20h16',
  eye: 'M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12zM12 9.500a2.500 2.500 0 100 5 2.500 2.500 0 000-5', hidden: 'M2 9s4 6 10 6 10-6 10-6M5 13l-2 3M10 15l-.5 3.500M14 15l.5 3.500M19 13l2 3',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 018 0v3', unlock: 'M6 11h12v9H6zM8 11V8a4 4 0 017.500-2',
  arrow: 'M6 3l12 10-6 .8L9 20z', blade: 'M4 14l11-11 5 5-11 11H4zM8 14h4', magnet: 'M5 4v8a7 7 0 0014 0V4h-5v8a2 2 0 01-4 0V4zM5 8h5M14 8h5',
  marker: 'M6 4h12v9l-6 7-6-7z', markIn: 'M16 5H8v14h8', markOut: 'M8 5h8v14H8', clear: 'M6 6l12 12M18 6L6 18',
  title: 'M5 6V4h14v2M12 4v16M9 20h6', fit: 'M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4',
  start: 'M6 5v14M19 5L9 12l10 7z', end: 'M18 5v14M5 5l10 7-10 7z', prev: 'M13 5l-8 7 8 7M20 5l-8 7 8 7', next: 'M11 5l8 7-8 7M4 5l8 7-8 7',
  reverse: 'M17 5L6 12l11 7z', play: 'M7 5l12 7-12 7z', stop: 'M6 6h12v12H6z', loop: 'M17 3l3 3-3 3M20 6H8a4 4 0 00-4 4v1M7 21l-3-3 3-3M4 18h12a4 4 0 004-4v-1',
  sound: 'M4 9v6h4l5 4V5L8 9zM16.500 9a4 4 0 010 6M19 6.500a8 8 0 010 11', muted: 'M4 9v6h4l5 4V5L8 9zM17 10l4 4M21 10l-4 4',
  trans: 'M3 5h18v14H3zM3 19L21 5',
  overlay: 'M3 4h13v11H3zM9 10h12v10H9z', ripple: 'M4 5v14M20 5v14M8 9l6 6M14 9l-6 6', crop: 'M7 2v15h15M2 7h15v15',
  full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  phone: 'M7 3h10v18H7zM7 7h10M7 15h10',
  reset: 'M5 12a7 7 0 107-7H7M10 2L7 5l3 3', key: 'M12 4l8 8-8 8-8-8z', music: 'M9 18V5l11-2v13M9 18a3 3 0 11-3-3 3 3 0 013 3zM20 16a3 3 0 11-3-3 3 3 0 013 3z',
};
export type IconName = keyof typeof PATHS;

const Icon = ({ n }: { n: IconName }) => <svg className={`icon ${n}`} viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[n]} /></svg>;

export default Icon;
