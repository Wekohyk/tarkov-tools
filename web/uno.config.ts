import { defineConfig, presetWind3 } from 'unocss'

const colors = {
  canvas: '#101416',
  panel: '#191f21',
  rail: '#181e20',
  raised: '#202729',
  well: '#13191b',
  line: '#313a3c',
  edge: '#272f31',
  ink: '#e7ebe7',
  copy: '#d8e0dd',
  muted: '#9ba8a9',
  faint: '#859497',
  amber: '#e5ba73',
  olive: '#a5c19b',
  positive: '#96d3a4',
  negative: '#ee977f',
  control: '#20282a',
  hover: '#2d3639',
  selected: '#393329',
}
const fontFamily = {
  sans: '"DIN Alternate", "PingFang SC", "Microsoft YaHei UI", "Noto Sans CJK SC", sans-serif',
  mono: '"SFMono-Regular", Consolas, "Liberation Mono", monospace',
}

export default defineConfig({
  presets: [presetWind3()],
  theme: {
    colors,
    fontFamily,
    breakpoints: {
      xs: '366px',
      sm: '541px',
      md: '761px',
      lg: '941px',
      xl: '1101px',
      wide: '1251px',
      full: '1650px',
    },
    animation: {
      keyframes: {
        slide: '{from{transform:translateX(18px);opacity:.2}to{transform:none;opacity:1}}',
        appear: '{from{transform:translateY(3px);opacity:.3}to{transform:none;opacity:1}}',
      },
      durations: { slide: '200ms', appear: '180ms' },
      timingFns: { slide: 'ease-out', appear: 'ease-out' },
    },
  },
  // The reset and server-sanitized guide markup share the same palette.
  preflights: [
    {
      getCSS: () =>
        ':root{' +
        Object.entries(colors)
          .map(([name, color]) => '--' + name + ':' + color)
          .join(';') +
        '}',
    },
  ],
  variants: [
    (matcher) =>
      matcher.startsWith('compact:')
        ? { matcher: matcher.slice(8), parent: '@media (min-width: 761px) and (max-height: 750px)' }
        : matcher,
  ],
  rules: [
    [
      'map-grid',
      {
        'background-color': '#111719',
        'background-image':
          'radial-gradient(circle,#3c484b70 .85px,transparent 1px),linear-gradient(#2d383935 1px,transparent 1px),linear-gradient(90deg,#2d383935 1px,transparent 1px)',
        'background-position': 'center',
        'background-size': '20px 20px,100px 100px,100px 100px',
      },
    ],
  ],
  shortcuts: {
    'align-row': 'flex items-center gap-8px',
    between: 'align-row justify-between',
    muted: 'text-muted text-12px',
    caption: 'align-row text-muted text-13px',
    digits: 'font-mono tabular-nums font-500 tracking-[-0.025em]',
    numeric: 'digits whitespace-nowrap text-11px xs:text-12px sm:text-13px lg:text-12px wide:text-13px',
    'numeric-label': 'block lg:hidden mb-4px text-11px font-sans tracking-normal text-muted',
    control: 'align-row justify-center whitespace-nowrap rounded-5px border text-13px font-550',
    btn: 'control min-h-38px px-14px py-8px text-copy border-[#3a4547] bg-control enabled:hover:bg-hover enabled:hover:border-[#566365]',
    'btn-primary':
      'control min-h-38px px-14px py-8px bg-amber border-amber text-[#251e13] font-650 enabled:hover:bg-[#f4cf90] enabled:hover:border-[#f4cf90]',
    'btn-danger':
      'control min-h-38px px-14px py-8px text-negative border-[#623d36] bg-[#342824] enabled:hover:bg-[#48312b]',
    'icon-btn':
      'control flex-none size-36px border-transparent text-muted enabled:hover:bg-hover enabled:hover:border-[#566365]',
    link: 'flex items-center gap-5px text-12px text-muted hover:text-amber',
    'action-link': 'flex items-center gap-5px text-12px text-amber hover:underline',
    segments: 'flex items-center p-3px gap-2px border border-line rounded-6px bg-[#101517]',
    segment:
      'flex flex-1 items-center justify-center gap-6px whitespace-nowrap min-h-30px rounded-3px text-13px px-13px py-4px text-muted enabled:hover:bg-[#232b2d] enabled:hover:text-ink',
    'segment-on': '!text-amber !bg-selected shadow-[inset_0_0_0_1px_#564832]',
    field:
      'w-full rounded-5px border border-line bg-well px-12px py-9px leading-[1.4] min-h-39px transition-colors',
    'input-frame':
      'flex items-center gap-9px min-w-0 w-full rounded-5px border border-line bg-well px-12px min-h-40px text-muted',
    'plain-input': 'flex-1 p-0 h-38px text-ink lt-md:text-16px lt-md:placeholder:text-13px',
    check: 'align-row w-fit cursor-pointer text-[#c2ceca] text-12px sm:text-13px',
    badge:
      'inline-flex items-center gap-4px align-middle text-11px font-500 leading-[1.6] py-1px px-6px border border-[#414b4c] rounded-3px text-[#c7d1ce]',
    fir: 'badge font-mono bg-[#233728] !border-[#395641] !text-positive',
    gate: 'min-h-dvh grid place-items-center bg-canvas p-20px',
    'nav-link':
      'align-row justify-center relative whitespace-nowrap text-[#aebbb9] font-500 hover:text-amber hover:no-underline',
    'bottom-nav-link': 'nav-link flex-col flex-1 gap-4px text-11px min-h-47px',
    filters: 'flex items-center flex-wrap gap-10px lg:gap-12px mb-18px',
    'filter-search': 'basis-full md:flex-[1_1_190px] lg:flex-[1_1_264px] lg:max-w-460px',
    'filter-select': 'text-13px flex-1 md:flex-none md:min-w-115px md:max-w-240px lg:min-w-132px',
    'mobile-sort': 'flex items-center lg:hidden md:ml-auto gap-15px md:gap-12px',
    subtools: 'between flex-wrap text-muted text-12px sm:text-13px mt-18px mb-14px',
    surface: 'bg-panel border border-line rounded-7px',
    panel: 'surface p-16px sm:p-19px lg:p-24px',
    'panel-title': 'flex items-center gap-10px text-16px',
    'panel-text': 'text-13px text-muted my-13px',
    'section-block': 'border-t border-line py-19px',
    'section-name': 'text-13px font-550 text-[#adbab7]',
    'data-table': 'lg:surface',
    row: 'bg-panel border border-line rounded-6px mb-10px overflow-hidden lg:mb-0 lg:rounded-none lg:border-0 lg:border-t lg:border-edge lg:hover:bg-[#1b2224]',
    'row-grid': 'grid items-center gap-10px wide:gap-14px w-full px-9px xs:px-15px wide:px-20px',
    'market-grid':
      'row-grid grid-cols-3 lg:grid-cols-[minmax(0,2fr)_repeat(5,minmax(94px,1fr))_15px] xl:grid-cols-[minmax(0,2.3fr)_repeat(5,minmax(90px,1fr))_17px]',
    'craft-grid':
      'row-grid grid-cols-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(94px,1fr)_minmax(80px,.8fr)_repeat(3,minmax(95px,1fr))_15px] xl:grid-cols-[minmax(0,2fr)_minmax(110px,1fr)_minmax(98px,1fr)_repeat(3,minmax(100px,1fr))_16px]',
    'check-grid':
      'row-grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(105px,1.15fr)] md:grid-cols-3 lg:grid-cols-[minmax(0,2.6fr)_minmax(80px,1fr)_175px_minmax(80px,1fr)_minmax(110px,1.3fr)_34px] lg:text-right',
    'task-grid':
      'row-grid grid-cols-[minmax(0,1fr)_28px_80px] md:grid-cols-[minmax(0,1fr)_48px_94px] lg:grid-cols-[minmax(180px,2fr)_minmax(95px,.8fr)_minmax(110px,1fr)_64px_76px_96px]',
    'row-head': 'lt-lg:hidden bg-raised text-12px text-[#aab6b4] rounded-t-7px min-h-44px',
    'row-trigger':
      'relative py-15px text-13px text-left lg:text-right lt-lg:gap-y-12px lt-lg:gap-x-6px sm:lt-lg:gap-x-12px',
    'row-title': 'block min-w-0 text-left [overflow-wrap:anywhere]',
    'row-name': 'text-14px full:text-15px font-550',
    'row-detail': 'block muted mt-4px min-w-0 max-w-full truncate',
    chev: 'size-16px text-muted transition-transform duration-180',
    'row-chevron': 'chev lt-lg:absolute lt-lg:top-15px lt-lg:right-15px',
    expanded:
      'bg-well border-t border-line p-15px md:py-20px md:px-24px animate-appear text-13px [overflow-wrap:anywhere]',
    'expanded-title': 'text-13px text-[#a9b8b6] mb-10px',
    line: 'between text-13px py-6px gap-14px',
    'line-value': 'digits text-right text-13px whitespace-nowrap',
    'line-total': 'line mt-10px pt-12px border-t border-line font-600',
    'task-jump': 'between w-full text-left text-13px py-8px hover:text-amber',
    'map-chunk':
      'p-16px lg:py-22px lg:px-23px full:p-26px compact:py-15px compact:px-20px border-b border-line',
    'map-float': 'bg-panel/96 border border-[#394347] shadow-[0_3px_12px_#070a0b42] rounded-6px',
    'map-hint':
      'map-float absolute top-65px md:top-88px left-1/2 -translate-x-1/2 w-max max-w-95% py-6px pr-9px pl-15px text-amber text-13px',
    'zoom-btn':
      'grid place-items-center w-full h-41px md:h-40px text-[#c3cecd] hover:bg-[#313b3f] hover:text-amber',
    'map-image': 'block absolute inset-0 size-full pointer-events-none',
  },
})
