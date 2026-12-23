/** Stroke icons on a 16px grid, drawn for this app. */
const paths = {
  files: 'M2.5 3.5h4l1.5 1.5h5.5v7.5h-11z',
  file: 'M4 2h5l3 3v9H4zM9 2v3h3',
  folderPlus: 'M2.5 3.5h4l1.5 1.5h5.5v7.5h-11zM8 7v4M6 9h4',
  filePlus: 'M4 2h5l3 3v9H4zM9 2v3h3M8 7.5v4M6 9.5h4',
  upload: 'M8 11V3M5 6l3-3 3 3M3 13h10',
  download: 'M8 3v8M5 8l3 3 3-3M3 13h10',
  outline: 'M3 4h10M5 8h8M7 12h6',
  search: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.5l3 3',
  check: 'M3 8.5l3 3 7-7',
  checklist: 'M2.5 4l1 1 2-2M2.5 11l1 1 2-2M8 4.5h6M8 11.5h6',
  history: 'M3 8a5 5 0 1 0 1.5-3.5M3 2.5v2.5h2.5M8 5.5V8l2 1.5',
  branch: 'M5 4.5v7M5 4.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM5 11.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM11 6.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM11 6.5c0 3-6 2-6 5',
  sigma: 'M11.5 4V3h-7L8.5 8l-4 5h7v-1',
  play: 'M5 3l8 5-8 5z',
  stop: 'M4.5 4.5h7v7h-7z',
  gear: 'M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M12.4 3.6L11 5M5 11l-1.4 1.4',
  sliders: 'M2.5 4.5h6M11.5 4.5h2M10 3v3M2.5 11.5h2M7.5 11.5h6M6 10v3',
  close: 'M4 4l8 8M12 4l-8 8',
  chevronRight: 'M6 4l4 4-4 4',
  chevronDown: 'M4 6l4 4 4-4',
  chevronUp: 'M4 10l4-4 4 4',
  sidebar: 'M2.5 3h11v10h-11zM6 3v10',
  panelBottom: 'M2.5 3h11v10h-11zM2.5 10h11',
  split: 'M2.5 3h11v10h-11zM8 3v10',
  source: 'M6 4L2.5 8 6 12M10 4l3.5 4L10 12',
  focus: 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10',
  zoomIn: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.5l3 3M5 7h4M7 5v4',
  zoomOut: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.5l3 3M5 7h4',
  fitWidth: 'M2.5 3v10M13.5 3v10M5 8h6M7 6L5 8l2 2M9 6l2 2-2 2',
  fitPage: 'M4 2.5h8v11H4zM6 6h4M6 8.5h4',
  print: 'M4.5 6V2.5h7V6M4.5 11.5h-2V6h11v5.5h-2M4.5 9.5h7v4h-7z',
  syncForward: 'M2.5 8h8M8 5l3 3-3 3M13.5 3v10',
  error: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM6 6l4 4M10 6l-4 4',
  warning: 'M8 2.5l6 10.5H2zM8 7v2.5M8 11.3v.2',
  info: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 7.5V11M8 5v.2',
  shield: 'M8 2l5 2v4c0 3-2 5-5 6-3-1-5-3-5-6V4z',
  home: 'M2.5 8L8 3l5.5 5M4 7v6.5h8V7',
  dot: 'M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  book: 'M3 3h4a1.5 1.5 0 0 1 1 1.5A1.5 1.5 0 0 1 9 3h4v9.5H9a1.5 1.5 0 0 0-1 1 1.5 1.5 0 0 0-1-1H3zM8 4.5v9',
  archive: 'M2.5 3h11v3h-11zM3.5 6v7h9V6M6.5 8.5h3',
  clock: 'M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM8 4.5V8l2.5 1.5',
  question: 'M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM6.2 6.2a1.8 1.8 0 1 1 2.6 1.6c-.6.3-.8.7-.8 1.4M8 11.3v.2',
  lock: 'M4 7.5h8v6H4zM5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5',
  flask: 'M6 2.5h4M6.5 2.5v4L3 12.5a1 1 0 0 0 1 1.5h8a1 1 0 0 0 1-1.5L9.5 6.5v-4M5 10h6',
  link: 'M6.5 9.5l3-3M7 4.8l1.5-1.5a2.6 2.6 0 0 1 3.7 3.7L10.7 8.5M9 11.2l-1.5 1.5a2.6 2.6 0 0 1-3.7-3.7L5.3 7.5',
} as const;

export type IconName = keyof typeof paths;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"
    >
      <path d={paths[name]} />
    </svg>
  );
}
