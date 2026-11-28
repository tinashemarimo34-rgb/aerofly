import * as THREE from 'three';
import type { AircraftConfiguration, AircraftSpecs } from '../types/aerofly.ts';

export type ExteriorPreset =
  | 'orbit360'
  | 'front'
  | 'port'
  | 'starboard'
  | 'rear'
  | 'top'
  | 'wings'
  | 'engines'
  | 'gear';

export interface AircraftExteriorProfile {
  key: string;
  displayName: string;
  manufacturer: 'Airbus' | 'Boeing';
  lengthM: number;
  wingspanM: number;
  fuselageRadiusX: number;
  fuselageRadiusY: number;
  wingSweepDeg: number;
  wingDihedralDeg: number;
  wingRootChord: number;
  wingTipChord: number;
  wingZOffset: number;
  wingYOffset: number;
  tailHeight: number;
  hStabSpan: number;
  engineCount: 2 | 4;
  engineRadius: number;
  engineLength: number;
  enginePositionsX: number[];
  enginePositionsZ: number[];
  enginePositionsY: number[];
  wingtipType: 'sharklet' | 'canted' | 'blended_scimitar' | 'split_scimitar' | 'raked' | 'fence';
  doubleDeckType: 'none' | 'a380_full' | 'b747_hump';
  cockpitMask: 'airbus_zorro' | 'airbus_classic' | 'boeing_787' | 'boeing_classic';
  chevrons: boolean;
  mainGearWheelsPerBogie: 2 | 4 | 6;
  hasCenterBodyGear: boolean;
  gearHeight: number;
  specs: AircraftSpecs;
}

const DEFAULT_PROFILE: AircraftExteriorProfile = {
  key: 'airbus-a350-900',
  displayName: 'Airbus A350-900',
  manufacturer: 'Airbus',
  lengthM: 66.8,
  wingspanM: 64.75,
  fuselageRadiusX: 2.98,
  fuselageRadiusY: 3.1,
  wingSweepDeg: 31.9,
  wingDihedralDeg: 5.5,
  wingRootChord: 10.6,
  wingTipChord: 2.4,
  wingZOffset: 1.8,
  wingYOffset: -1.15,
  tailHeight: 9.6,
  hStabSpan: 20.5,
  engineCount: 2,
  engineRadius: 1.56,
  engineLength: 4.9,
  enginePositionsX: [10.4],
  enginePositionsZ: [-3.4],
  enginePositionsY: [-2.15],
  wingtipType: 'blended_scimitar',
  doubleDeckType: 'none',
  cockpitMask: 'airbus_zorro',
  chevrons: false,
  mainGearWheelsPerBogie: 4,
  hasCenterBodyGear: false,
  gearHeight: 2.8,
  specs: {
    length_m: 66.8,
    wingspan_m: 64.75,
    range_km: 15000,
    cruise_mach: '0.85',
    max_altitude_ft: 43100,
    engine_model: 'Rolls-Royce Trent XWB-84',
    engine_count: 2,
  },
};

export const AIRCRAFT_EXTERIOR_PROFILES: Record<string, AircraftExteriorProfile> = {
  'airbus a320': {
    ...DEFAULT_PROFILE,
    key: 'airbus-a320',
    displayName: 'Airbus A320',
    manufacturer: 'Airbus',
    lengthM: 37.57,
    wingspanM: 35.8,
    fuselageRadiusX: 1.98,
    fuselageRadiusY: 2.08,
    wingSweepDeg: 25,
    wingDihedralDeg: 5.2,
    wingRootChord: 6.1,
    wingTipChord: 1.55,
    wingZOffset: 0.4,
    wingYOffset: -0.95,
    tailHeight: 6.2,
    hStabSpan: 12.4,
    engineCount: 2,
    engineRadius: 1.05,
    engineLength: 3.3,
    enginePositionsX: [5.9],
    enginePositionsZ: [-2.3],
    enginePositionsY: [-1.62],
    wingtipType: 'sharklet',
    doubleDeckType: 'none',
    cockpitMask: 'airbus_classic',
    chevrons: false,
    mainGearWheelsPerBogie: 2,
    hasCenterBodyGear: false,
    gearHeight: 2.05,
    specs: {
      length_m: 37.57,
      wingspan_m: 35.8,
      range_km: 6150,
      cruise_mach: '0.78',
      max_altitude_ft: 39800,
      engine_model: 'CFM56-5B / IAE V2500',
      engine_count: 2,
    },
  },
  'airbus a321neo': {
    ...DEFAULT_PROFILE,
    key: 'airbus-a321neo',
    displayName: 'Airbus A321neo',
    manufacturer: 'Airbus',
    lengthM: 44.51,
    wingspanM: 35.8,
    fuselageRadiusX: 1.98,
    fuselageRadiusY: 2.08,
    wingSweepDeg: 25,
    wingDihedralDeg: 5.2,
    wingRootChord: 6.3,
    wingTipChord: 1.6,
    wingZOffset: 0.5,
    wingYOffset: -0.95,
    tailHeight: 6.4,
    hStabSpan: 12.6,
    engineCount: 2,
    engineRadius: 1.24,
    engineLength: 3.7,
    enginePositionsX: [6.0],
    enginePositionsZ: [-2.5],
    enginePositionsY: [-1.7],
    wingtipType: 'sharklet',
    doubleDeckType: 'none',
    cockpitMask: 'airbus_zorro',
    chevrons: false,
    mainGearWheelsPerBogie: 2,
    hasCenterBodyGear: false,
    gearHeight: 2.15,
    specs: {
      length_m: 44.51,
      wingspan_m: 35.8,
      range_km: 7400,
      cruise_mach: '0.79',
      max_altitude_ft: 39800,
      engine_model: 'CFM LEAP-1A / PW1133G',
      engine_count: 2,
    },
  },
  'airbus a330': {
    ...DEFAULT_PROFILE,
    key: 'airbus-a330',
    displayName: 'Airbus A330',
    manufacturer: 'Airbus',
    lengthM: 63.66,
    wingspanM: 60.3,
    fuselageRadiusX: 2.82,
    fuselageRadiusY: 2.9,
    wingSweepDeg: 30,
    wingDihedralDeg: 5.4,
    wingRootChord: 9.8,
    wingTipChord: 2.2,
    wingZOffset: 1.4,
    wingYOffset: -1.1,
    tailHeight: 9.2,
    hStabSpan: 19.4,
    engineCount: 2,
    engineRadius: 1.48,
    engineLength: 4.5,
    enginePositionsX: [9.4],
    enginePositionsZ: [-3.1],
    enginePositionsY: [-2.05],
    wingtipType: 'canted',
    doubleDeckType: 'none',
    cockpitMask: 'airbus_classic',
    chevrons: false,
    mainGearWheelsPerBogie: 4,
    hasCenterBodyGear: false,
    gearHeight: 2.65,
    specs: {
      length_m: 63.66,
      wingspan_m: 60.3,
      range_km: 13450,
      cruise_mach: '0.82',
      max_altitude_ft: 41450,
      engine_model: 'Rolls-Royce Trent 700 / 7000',
      engine_count: 2,
    },
  },
  'airbus a350-900': DEFAULT_PROFILE,
  'airbus a350-1000': {
    ...DEFAULT_PROFILE,
    key: 'airbus-a350-1000',
    displayName: 'Airbus A350-1000',
    manufacturer: 'Airbus',
    lengthM: 73.79,
    wingspanM: 64.75,
    fuselageRadiusX: 2.98,
    fuselageRadiusY: 3.1,
    wingSweepDeg: 31.9,
    wingDihedralDeg: 5.5,
    wingRootChord: 11.2,
    wingTipChord: 2.5,
    wingZOffset: 1.6,
    wingYOffset: -1.15,
    tailHeight: 10.1,
    hStabSpan: 21.2,
    engineCount: 2,
    engineRadius: 1.64,
    engineLength: 5.1,
    enginePositionsX: [10.6],
    enginePositionsZ: [-3.7],
    enginePositionsY: [-2.22],
    wingtipType: 'blended_scimitar',
    doubleDeckType: 'none',
    cockpitMask: 'airbus_zorro',
    chevrons: false,
    mainGearWheelsPerBogie: 6,
    hasCenterBodyGear: false,
    gearHeight: 2.95,
    specs: {
      length_m: 73.79,
      wingspan_m: 64.75,
      range_km: 16100,
      cruise_mach: '0.85',
      max_altitude_ft: 43100,
      engine_model: 'Rolls-Royce Trent XWB-97',
      engine_count: 2,
    },
  },
  'airbus a380-800': {
    ...DEFAULT_PROFILE,
    key: 'airbus-a380-800',
    displayName: 'Airbus A380-800',
    manufacturer: 'Airbus',
    lengthM: 72.72,
    wingspanM: 79.75,
    fuselageRadiusX: 3.57,
    fuselageRadiusY: 4.35,
    wingSweepDeg: 33.5,
    wingDihedralDeg: 6.0,
    wingRootChord: 15.8,
    wingTipChord: 3.4,
    wingZOffset: 2.4,
    wingYOffset: -1.65,
    tailHeight: 14.2,
    hStabSpan: 30.4,
    engineCount: 4,
    engineRadius: 1.56,
    engineLength: 4.8,
    enginePositionsX: [12.4, 22.8],
    enginePositionsZ: [-4.2, 2.2],
    enginePositionsY: [-2.75, -2.15],
    wingtipType: 'fence',
    doubleDeckType: 'a380_full',
    cockpitMask: 'airbus_classic',
    chevrons: false,
    mainGearWheelsPerBogie: 4,
    hasCenterBodyGear: true,
    gearHeight: 3.25,
    specs: {
      length_m: 72.72,
      wingspan_m: 79.75,
      range_km: 14800,
      cruise_mach: '0.85',
      max_altitude_ft: 43000,
      engine_model: 'Engine Alliance GP7200 / Trent 900 (x4)',
      engine_count: 4,
    },
  },
  'boeing 737 max': {
    ...DEFAULT_PROFILE,
    key: 'boeing-737-max',
    displayName: 'Boeing 737 MAX',
    manufacturer: 'Boeing',
    lengthM: 39.52,
    wingspanM: 35.9,
    fuselageRadiusX: 1.88,
    fuselageRadiusY: 2.01,
    wingSweepDeg: 25,
    wingDihedralDeg: 5.8,
    wingRootChord: 6.2,
    wingTipChord: 1.5,
    wingZOffset: 0.7,
    wingYOffset: -0.92,
    tailHeight: 6.4,
    hStabSpan: 14.3,
    engineCount: 2,
    engineRadius: 1.12,
    engineLength: 3.45,
    enginePositionsX: [5.6],
    enginePositionsZ: [-2.0],
    enginePositionsY: [-1.52],
    wingtipType: 'split_scimitar',
    doubleDeckType: 'none',
    cockpitMask: 'boeing_classic',
    chevrons: true,
    mainGearWheelsPerBogie: 2,
    hasCenterBodyGear: false,
    gearHeight: 1.95,
    specs: {
      length_m: 39.52,
      wingspan_m: 35.9,
      range_km: 6570,
      cruise_mach: '0.79',
      max_altitude_ft: 41000,
      engine_model: 'CFM International LEAP-1B',
      engine_count: 2,
    },
  },
  'boeing 747-8': {
    ...DEFAULT_PROFILE,
    key: 'boeing-747-8',
    displayName: 'Boeing 747-8',
    manufacturer: 'Boeing',
    lengthM: 76.25,
    wingspanM: 68.4,
    fuselageRadiusX: 3.25,
    fuselageRadiusY: 3.45,
    wingSweepDeg: 37.5,
    wingDihedralDeg: 6.2,
    wingRootChord: 13.8,
    wingTipChord: 2.5,
    wingZOffset: 1.6,
    wingYOffset: -1.35,
    tailHeight: 12.1,
    hStabSpan: 22.1,
    engineCount: 4,
    engineRadius: 1.46,
    engineLength: 4.5,
    enginePositionsX: [11.2, 20.6],
    enginePositionsZ: [-4.0, 2.8],
    enginePositionsY: [-2.35, -1.75],
    wingtipType: 'raked',
    doubleDeckType: 'b747_hump',
    cockpitMask: 'boeing_classic',
    chevrons: true,
    mainGearWheelsPerBogie: 4,
    hasCenterBodyGear: true,
    gearHeight: 3.05,
    specs: {
      length_m: 76.25,
      wingspan_m: 68.4,
      range_km: 14320,
      cruise_mach: '0.855',
      max_altitude_ft: 43100,
      engine_model: 'General Electric GEnx-2B67 (x4)',
      engine_count: 4,
    },
  },
  'boeing 777-300er': {
    ...DEFAULT_PROFILE,
    key: 'boeing-777-300er',
    displayName: 'Boeing 777-300ER',
    manufacturer: 'Boeing',
    lengthM: 73.86,
    wingspanM: 64.8,
    fuselageRadiusX: 3.1,
    fuselageRadiusY: 3.16,
    wingSweepDeg: 31.6,
    wingDihedralDeg: 5.5,
    wingRootChord: 11.4,
    wingTipChord: 2.3,
    wingZOffset: 1.5,
    wingYOffset: -1.2,
    tailHeight: 10.6,
    hStabSpan: 21.5,
    engineCount: 2,
    engineRadius: 1.78,
    engineLength: 5.35,
    enginePositionsX: [10.4],
    enginePositionsZ: [-3.5],
    enginePositionsY: [-2.3],
    wingtipType: 'raked',
    doubleDeckType: 'none',
    cockpitMask: 'boeing_classic',
    chevrons: false,
    mainGearWheelsPerBogie: 6,
    hasCenterBodyGear: false,
    gearHeight: 3.0,
    specs: {
      length_m: 73.86,
      wingspan_m: 64.8,
      range_km: 13650,
      cruise_mach: '0.84',
      max_altitude_ft: 43100,
      engine_model: 'General Electric GE90-115B',
      engine_count: 2,
    },
  },
  'boeing 787-9 dreamliner': {
    ...DEFAULT_PROFILE,
    key: 'boeing-787-9-dreamliner',
    displayName: 'Boeing 787-9 Dreamliner',
    manufacturer: 'Boeing',
    lengthM: 62.81,
    wingspanM: 60.12,
    fuselageRadiusX: 2.88,
    fuselageRadiusY: 2.98,
    wingSweepDeg: 32.2,
    wingDihedralDeg: 7.4,
    wingRootChord: 9.8,
    wingTipChord: 2.05,
    wingZOffset: 1.2,
    wingYOffset: -1.1,
    tailHeight: 9.4,
    hStabSpan: 19.6,
    engineCount: 2,
    engineRadius: 1.54,
    engineLength: 4.7,
    enginePositionsX: [9.5],
    enginePositionsZ: [-3.2],
    enginePositionsY: [-2.0],
    wingtipType: 'raked',
    doubleDeckType: 'none',
    cockpitMask: 'boeing_787',
    chevrons: true,
    mainGearWheelsPerBogie: 4,
    hasCenterBodyGear: false,
    gearHeight: 2.7,
    specs: {
      length_m: 62.81,
      wingspan_m: 60.12,
      range_km: 14140,
      cruise_mach: '0.85',
      max_altitude_ft: 43100,
      engine_model: 'GEnx-1B / Rolls-Royce Trent 1000',
      engine_count: 2,
    },
  },
};

export function resolveExteriorProfile(cfg: AircraftConfiguration): AircraftExteriorProfile {
  const m = cfg.model.trim().toLowerCase();
  if (AIRCRAFT_EXTERIOR_PROFILES[m]) {
    return {
      ...AIRCRAFT_EXTERIOR_PROFILES[m],
      specs: cfg.specs || AIRCRAFT_EXTERIOR_PROFILES[m].specs,
    };
  }
  for (const [k, prof] of Object.entries(AIRCRAFT_EXTERIOR_PROFILES)) {
    if (m.includes(k) || k.includes(m)) {
      return {
        ...prof,
        displayName: cfg.model,
        specs: cfg.specs || prof.specs,
      };
    }
  }
  return {
    ...DEFAULT_PROFILE,
    displayName: cfg.model,
    specs: cfg.specs || DEFAULT_PROFILE.specs,
  };
}

function createLiveryTexture(profile: AircraftExteriorProfile, maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;

  // Clean pearl-silver aircraft fuselage paint
  const baseGrad = ctx.createLinearGradient(0, 0, 0, 1024);
  baseGrad.addColorStop(0, '#f8fafc');
  baseGrad.addColorStop(0.32, '#f1f5f9');
  baseGrad.addColorStop(0.5, '#071124'); // Deep midnight navy belly
  baseGrad.addColorStop(0.68, '#f1f5f9');
  baseGrad.addColorStop(1, '#f8fafc');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, 2048, 1024);

  // Subtle fuselage panel rings
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.06)';
  ctx.lineWidth = 2;
  for (let x = 140; x < 1940; x += 72) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 1024);
    ctx.stroke();
  }

  // Belly midnight-navy curve & Champagne Gold cheatline along starboard (y~340) and port (y~684)
  // Remember v=0 top -> v=0.25 starboard mid -> v=0.5 belly -> v=0.75 port mid -> v=1.0 top
  ctx.fillStyle = '#071124';
  ctx.fillRect(140, 355, 1780, 314);

  // Gold twin cheatlines along port & starboard flanks
  ctx.fillStyle = '#C8A24D';
  ctx.fillRect(150, 344, 1760, 12);
  ctx.fillRect(150, 668, 1760, 12);

  // Forward livery sweep near tail
  ctx.fillStyle = '#071124';
  ctx.beginPath();
  ctx.moveTo(1560, 0);
  ctx.lineTo(2048, 0);
  ctx.lineTo(2048, 1024);
  ctx.lineTo(1560, 1024);
  ctx.lineTo(1660, 512);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#C8A24D';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(1560, 0);
  ctx.lineTo(1660, 512);
  ctx.lineTo(1560, 1024);
  ctx.stroke();

  // Window bands on starboard (y ~ 240) and port (y ~ 784)
  const drawWindowLine = (yCenter: number) => {
    const winStart = 310;
    const winEnd = 1650;
    const step = profile.lengthM > 65 ? 20 : 25;
    for (let x = winStart; x < winEnd; x += step) {
      // Skip door zones
      if (Math.abs(x - 350) < 22 || Math.abs(x - 920) < 24 || Math.abs(x - 1480) < 22) continue;
      ctx.fillStyle = '#0f2744';
      ctx.beginPath();
      ctx.roundRect(x, yCenter - 11, 10, 22, 4);
      ctx.fill();
      ctx.fillStyle = 'rgba(226, 199, 125, 0.32)';
      ctx.fillRect(x + 2, yCenter - 7, 6, 7);
    }
  };

  drawWindowLine(238);
  drawWindowLine(786);

  // Upper deck windows for A380 & 747-8
  if (profile.doubleDeckType === 'a380_full') {
    drawWindowLine(170);
    drawWindowLine(854);
  } else if (profile.doubleDeckType === 'b747_hump') {
    for (let x = 280; x < 740; x += 22) {
      ctx.fillStyle = '#0f2744';
      ctx.beginPath();
      ctx.roundRect(x, 162, 10, 20, 4);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(x, 842, 10, 20, 4);
      ctx.fill();
    }
  }

  // Passenger cabin doors outline
  [350, 920, 1480].forEach((dx) => {
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.45)';
    ctx.lineWidth = 3;
    ctx.strokeRect(dx - 11, 214, 22, 54);
    ctx.strokeRect(dx - 11, 756, 22, 54);
  });

  // Cockpit glazing & dark mask near nose (x ~ 130..215)
  const drawCockpitWindows = () => {
    const maskX = 128;
    if (profile.cockpitMask === 'airbus_zorro') {
      ctx.fillStyle = '#0a0f1c';
      ctx.beginPath();
      ctx.roundRect(maskX - 8, 90, 96, 118, 20);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(maskX - 8, 816, 96, 118, 20);
      ctx.fill();
    }
    ctx.fillStyle = '#091529';
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 3;
    // Starboard cockpit panes
    ctx.beginPath();
    ctx.roundRect(maskX, 105, 72, 34, 6);
    ctx.fill();
    ctx.stroke();
    // Port cockpit panes
    ctx.beginPath();
    ctx.roundRect(maskX, 885, 72, 34, 6);
    ctx.fill();
    ctx.stroke();
    // Nose radome subtle seam
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(98, 0);
    ctx.lineTo(98, 1024);
    ctx.stroke();
  };
  drawCockpitWindows();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createTailFinTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#071124';
  ctx.fillRect(0, 0, 512, 512);

  // Sweeping gold wing ribbons
  ctx.strokeStyle = '#C8A24D';
  ctx.lineWidth = 18;
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(60, 440 - i * 48);
    ctx.quadraticCurveTo(250, 290 - i * 42, 460, 120 - i * 32);
    ctx.stroke();
  }

  ctx.fillStyle = '#E2C77D';
  ctx.font = '700 44px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('AEROFLY', 270, 465);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createFuselageDecalTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 1024, 256);

  ctx.fillStyle = '#071124';
  ctx.font = '800 132px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('AEROFLY', 512, 118);

  ctx.fillStyle = '#C8A24D';
  ctx.fillRect(140, 198, 744, 14);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function buildLoftedFuselageGeometry(profile: AircraftExteriorProfile): THREE.BufferGeometry {
  const zSegments = 56;
  const radialSegments = 40;
  const halfLen = profile.lengthM / 2;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iz = 0; iz <= zSegments; iz++) {
    const t = iz / zSegments; // 0 nose -> 1 tail
    const z = -halfLen + t * profile.lengthM;

    let rx = profile.fuselageRadiusX;
    let ry = profile.fuselageRadiusY;
    let yCenter = 0;

    // Nose cone smooth ogive taper (t in 0..0.14)
    if (t < 0.14) {
      const nt = t / 0.14;
      const factor = Math.pow(Math.sin((nt * Math.PI) / 2), 0.72);
      rx *= factor;
      ry *= factor;
      yCenter -= (1 - nt) * profile.fuselageRadiusY * 0.24;
    }

    // Tail cone smooth aerodynamic taper (t in 0.74..1.0)
    if (t > 0.74) {
      const tt = (t - 0.74) / 0.26;
      const factor = Math.max(0.06, Math.cos((tt * Math.PI) / 2) * 0.94 + 0.06);
      rx *= factor;
      ry *= Math.max(0.08, Math.pow(factor, 0.85));
      yCenter += tt * profile.fuselageRadiusY * 0.36;
    }

    // Signature fuselage cross-section shaping
    for (let ir = 0; ir <= radialSegments; ir++) {
      const v = ir / radialSegments;
      const theta = v * Math.PI * 2; // 0=top, PI/2=starboard, PI=belly, 3PI/2=port
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      let localY = cosT * ry;
      let localX = sinT * rx;

      if (profile.doubleDeckType === 'a380_full' && cosT > 0) {
        // Tall ovoid upper deck crown along full fuselage
        localY *= 1.16;
        localX *= 0.96 + 0.04 * (1 - cosT);
      } else if (profile.doubleDeckType === 'b747_hump' && t > 0.06 && t < 0.42 && cosT > 0.08) {
        // Iconic 747-8 upper deck hump tapering cleanly back into main roof
        const humpEnv = Math.sin(Math.min(1, Math.max(0, (t - 0.06) / 0.36)) * Math.PI);
        localY += cosT * 1.48 * humpEnv;
      }

      positions.push(localX, yCenter + localY, z);
      uvs.push(t, v);
    }
  }

  const stride = radialSegments + 1;
  for (let iz = 0; iz < zSegments; iz++) {
    for (let ir = 0; ir < radialSegments; ir++) {
      const a = iz * stride + ir;
      const b = (iz + 1) * stride + ir;
      const c = (iz + 1) * stride + (ir + 1);
      const d = iz * stride + (ir + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createSweptWingSide(
  side: -1 | 1,
  profile: AircraftExteriorProfile,
  wingMat: THREE.Material,
  trimMat: THREE.Material,
  navLightColor: number
): THREE.Group {
  const grp = new THREE.Group();
  const halfSpan = profile.wingspanM / 2;
  const wingStartX = profile.fuselageRadiusX * 0.72;
  const spanLen = halfSpan - wingStartX;
  const sweepTan = Math.tan(THREE.MathUtils.degToRad(profile.wingSweepDeg));
  const dihedralRad = THREE.MathUtils.degToRad(profile.wingDihedralDeg);

  // Build swept airfoil slab using ExtrudeGeometry for crisp leading/trailing edges
  const wingShape = new THREE.Shape();
  const zLeadRoot = -profile.wingRootChord * 0.45;
  const zTrailRoot = profile.wingRootChord * 0.55;
  const zLeadTip = zLeadRoot + spanLen * sweepTan;
  const zTrailTip = zLeadTip + profile.wingTipChord;

  wingShape.moveTo(0, zLeadRoot);
  wingShape.lineTo(side * spanLen, zLeadTip);
  wingShape.lineTo(side * spanLen, zTrailTip);
  wingShape.lineTo(0, zTrailRoot);
  wingShape.closePath();

  const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
    depth: 0.42,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.22,
    bevelSegments: 2,
  });
  wingGeo.rotateX(Math.PI / 2);

  const wingMesh = new THREE.Mesh(wingGeo, wingMat);
  wingMesh.position.set(side * wingStartX, 0.22, 0);
  wingMesh.rotation.z = side * dihedralRad;
  wingMesh.castShadow = true;
  wingMesh.receiveShadow = true;
  grp.add(wingMesh);

  // Flap-track canoes under trailing edge (distinct jetliner realism)
  const canoeGeo = new THREE.ConeGeometry(0.18, 2.2, 8);
  canoeGeo.rotateX(Math.PI / 2);
  [0.24, 0.46, 0.68].forEach((frac) => {
    const cx = side * (wingStartX + spanLen * frac);
    const cz = THREE.MathUtils.lerp(zTrailRoot, zTrailTip, frac) - 0.55;
    const cy = Math.tan(dihedralRad) * spanLen * frac - 0.24;
    const canoe = new THREE.Mesh(canoeGeo, trimMat);
    canoe.position.set(cx, cy, cz);
    grp.add(canoe);
  });

  // Model-specific Wingtip Devices
  const tipX = side * halfSpan;
  const tipY = Math.tan(dihedralRad) * spanLen;
  const tipZ = (zLeadTip + zTrailTip) / 2;

  if (profile.wingtipType === 'sharklet' || profile.wingtipType === 'blended_scimitar' || profile.wingtipType === 'canted') {
    const h = profile.wingtipType === 'blended_scimitar' ? 2.15 : 2.35;
    const shark = new THREE.Mesh(new THREE.BoxGeometry(0.14, h, profile.wingTipChord * 0.85), trimMat);
    shark.position.set(tipX + side * 0.22, tipY + h / 2 - 0.1, tipZ + 0.35);
    shark.rotation.z = -side * 0.28;
    shark.rotation.x = 0.28;
    grp.add(shark);
  } else if (profile.wingtipType === 'split_scimitar') {
    const up = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.9, profile.wingTipChord * 0.72), trimMat);
    up.position.set(tipX + side * 0.18, tipY + 0.85, tipZ + 0.35);
    up.rotation.z = -side * 0.26;
    up.rotation.x = 0.3;
    grp.add(up);

    const dn = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.05, profile.wingTipChord * 0.48), trimMat);
    dn.position.set(tipX + side * 0.14, tipY - 0.45, tipZ + 0.45);
    dn.rotation.z = side * 0.24;
    dn.rotation.x = 0.25;
    grp.add(dn);
  } else if (profile.wingtipType === 'fence') {
    // Classic A380 arrow wingtip fence
    const fence = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.65, profile.wingTipChord * 0.9), trimMat);
    fence.position.set(tipX, tipY + 0.25, tipZ + 0.15);
    grp.add(fence);
  } else if (profile.wingtipType === 'raked') {
    const raked = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.16, profile.wingTipChord * 0.65), wingMat);
    raked.position.set(tipX + side * 0.85, tipY + 0.22, tipZ + 1.05);
    raked.rotation.y = -side * 0.62;
    raked.rotation.z = side * dihedralRad * 1.6;
    grp.add(raked);
  }

  // Wingtip Navigation Strobe (Port Red / Starboard Green)
  const navBulb = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 10, 10),
    new THREE.MeshBasicMaterial({ color: navLightColor })
  );
  navBulb.position.set(tipX, tipY + 0.1, zLeadTip + 0.2);
  grp.add(navBulb);

  return grp;
}

function createTurbofanEngine(
  profile: AircraftExteriorProfile,
  cowlingMat: THREE.Material,
  darkMetalMat: THREE.Material,
  goldTrimMat: THREE.Material
): THREE.Group {
  const grp = new THREE.Group();
  const r = profile.engineRadius;
  const len = profile.engineLength;

  // Outer aerodynamic nacelle cowl
  const outerCowl = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.94, r * 0.99, len, 28, 1, true),
    cowlingMat
  );
  outerCowl.rotation.x = Math.PI / 2;
  outerCowl.castShadow = true;
  grp.add(outerCowl);

  // Polished Titanium / Gold-edged Intake Lip Ring
  const lipRing = new THREE.Mesh(new THREE.TorusGeometry(r * 0.94, r * 0.08, 12, 28), goldTrimMat);
  lipRing.position.set(0, 0, -len / 2);
  grp.add(lipRing);

  // Dark Inner Intake Barrel & Fan Hub
  const innerBarrel = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.84, r * 0.84, len * 0.45, 24),
    darkMetalMat
  );
  innerBarrel.rotation.x = Math.PI / 2;
  innerBarrel.position.set(0, 0, -len * 0.22);
  grp.add(innerBarrel);

  // Conical Spinner + Spiral Dot Detail
  const spinner = new THREE.Mesh(
    new THREE.ConeGeometry(r * 0.28, r * 0.55, 16),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.8 })
  );
  spinner.rotation.x = -Math.PI / 2;
  spinner.position.set(0, 0, -len * 0.42);
  grp.add(spinner);

  // Exhaust Core Nozzle (plus chevron serrations on 737 MAX / 747-8 / 787-9)
  const exhaust = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.58, r * 0.42, len * 0.34, profile.chevrons ? 14 : 24),
    darkMetalMat
  );
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0, 0, len * 0.54);
  grp.add(exhaust);

  if (profile.chevrons) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const tooth = new THREE.Mesh(new THREE.ConeGeometry(r * 0.14, 0.36, 4), cowlingMat);
      tooth.position.set(Math.sin(a) * r * 0.82, Math.cos(a) * r * 0.82, len * 0.52);
      tooth.rotation.x = Math.PI / 2;
      grp.add(tooth);
    }
  }

  // Swept Underwing Pylon
  const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.28, r * 1.15, len * 0.72), cowlingMat);
  pylon.position.set(0, r * 0.92, -len * 0.05);
  grp.add(pylon);

  return grp;
}

function createLandingGearBogie(
  wheelsCount: 2 | 4 | 6,
  height: number,
  strutMat: THREE.Material,
  tireMat: THREE.Material
): THREE.Group {
  const grp = new THREE.Group();
  const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.11, height, 12), strutMat);
  strut.position.set(0, -height / 2, 0);
  grp.add(strut);

  const wheelRadius = 0.46;
  const wheelWidth = 0.24;
  const tireGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, wheelWidth, 18);
  tireGeo.rotateZ(Math.PI / 2);

  const rows = wheelsCount === 2 ? [0] : wheelsCount === 4 ? [-0.55, 0.55] : [-0.95, 0, 0.95];
  if (rows.length > 1) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.16, rows[rows.length - 1] * 2 + 0.3), strutMat);
    beam.position.set(0, -height + 0.12, 0);
    grp.add(beam);
  }

  for (const rz of rows) {
    [-0.28, 0.28].forEach((rx) => {
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.position.set(rx, -height + wheelRadius * 0.25, rz);
      tire.castShadow = true;
      grp.add(tire);
    });
  }

  return grp;
}

export function buildRealisticAircraftExterior(
  cfg: AircraftConfiguration,
  maxAnisotropy = 4
): { group: THREE.Group; profile: AircraftExteriorProfile } {
  const profile = resolveExteriorProfile(cfg);
  const root = new THREE.Group();

  const liveryTex = createLiveryTexture(profile, maxAnisotropy);
  const tailTex = createTailFinTexture(maxAnisotropy);
  const decalTex = createFuselageDecalTexture(maxAnisotropy);

  const fuselageMat = new THREE.MeshPhysicalMaterial({
    map: liveryTex,
    roughness: 0.28,
    metalness: 0.22,
    clearcoat: 0.65,
    clearcoatRoughness: 0.16,
  });

  const wingMat = new THREE.MeshPhysicalMaterial({
    color: 0xe2e8f0,
    roughness: 0.34,
    metalness: 0.38,
    clearcoat: 0.4,
  });

  const navyTrimMat = new THREE.MeshPhysicalMaterial({
    color: 0x071124,
    roughness: 0.32,
    metalness: 0.35,
    clearcoat: 0.55,
  });

  const goldTrimMat = new THREE.MeshPhysicalMaterial({
    color: 0xc8a24d,
    roughness: 0.22,
    metalness: 0.88,
  });

  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.45,
    metalness: 0.72,
  });

  const strutMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.3,
    metalness: 0.82,
  });

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.88,
    metalness: 0.05,
  });

  // 1. Lofted Fuselage Barrel + Nose + Tail Cone
  const fuselageGeo = buildLoftedFuselageGeometry(profile);
  const fuselageMesh = new THREE.Mesh(fuselageGeo, fuselageMat);
  fuselageMesh.castShadow = true;
  fuselageMesh.receiveShadow = true;
  root.add(fuselageMesh);

  // Starboard & Port conformal AEROFLY fuselage titles
  const decalMat = new THREE.MeshBasicMaterial({
    map: decalTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const decalW = Math.min(11.5, profile.lengthM * 0.24);
  const decalH = decalW * 0.24;
  [-1, 1].forEach((side) => {
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(decalW, decalH), decalMat);
    patch.position.set(
      side * (profile.fuselageRadiusX + 0.05),
      profile.fuselageRadiusY * 0.45,
      -profile.lengthM * 0.2
    );
    patch.rotation.y = side === 1 ? Math.PI / 2 : -Math.PI / 2;
    root.add(patch);
  });

  // 2. Main Swept Wings + Winglets
  root.add(createSweptWingSide(1, profile, wingMat, navyTrimMat, 0x22c55e));
  root.add(createSweptWingSide(-1, profile, wingMat, navyTrimMat, 0xef4444));
  // Position wings vertically at wingYOffset and longitudinally at wingZOffset
  root.children[root.children.length - 1].position.set(0, profile.wingYOffset, profile.wingZOffset);
  root.children[root.children.length - 2].position.set(0, profile.wingYOffset, profile.wingZOffset);

  // Wing-body Belly Fairing
  const fairing = new THREE.Mesh(
    new THREE.BoxGeometry(profile.fuselageRadiusX * 1.95, profile.fuselageRadiusY * 0.5, profile.wingRootChord * 1.35),
    navyTrimMat
  );
  fairing.position.set(0, profile.wingYOffset * 0.88, profile.wingZOffset + 0.6);
  root.add(fairing);

  // 3. Vertical Tail Stabilizer with AEROFLY Fin Emblem
  const halfLen = profile.lengthM / 2;
  const tailShape = new THREE.Shape();
  const tailBaseLen = profile.tailHeight * 0.92;
  tailShape.moveTo(0, 0);
  tailShape.lineTo(tailBaseLen * 0.58, profile.tailHeight);
  tailShape.lineTo(tailBaseLen * 0.94, profile.tailHeight);
  tailShape.lineTo(tailBaseLen, 0);
  tailShape.closePath();

  const tailGeo = new THREE.ExtrudeGeometry(tailShape, {
    depth: 0.36,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.12,
    bevelSegments: 2,
  });
  tailGeo.rotateY(Math.PI / 2);
  const vStabMat = new THREE.MeshPhysicalMaterial({
    map: tailTex,
    roughness: 0.3,
    metalness: 0.25,
    clearcoat: 0.55,
  });
  const vStab = new THREE.Mesh(tailGeo, vStabMat);
  vStab.position.set(-0.18, profile.fuselageRadiusY * 0.65, halfLen - tailBaseLen * 1.02);
  vStab.castShadow = true;
  root.add(vStab);

  // 4. Horizontal Tailplanes
  const hHalf = profile.hStabSpan / 2;
  [-1, 1].forEach((side) => {
    const hsShape = new THREE.Shape();
    hsShape.moveTo(0, -1.6);
    hsShape.lineTo(side * hHalf, 1.8);
    hsShape.lineTo(side * hHalf, 3.0);
    hsShape.lineTo(0, 2.2);
    hsShape.closePath();
    const hsGeo = new THREE.ExtrudeGeometry(hsShape, {
      depth: 0.22,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.08,
      bevelSegments: 1,
    });
    hsGeo.rotateX(Math.PI / 2);
    const hs = new THREE.Mesh(hsGeo, wingMat);
    hs.position.set(0, profile.fuselageRadiusY * 0.42, halfLen - 5.2);
    hs.rotation.z = side * 0.09;
    root.add(hs);
  });

  // 5. Turbofan Engines (Port & Starboard mirrored)
  profile.enginePositionsX.forEach((ex, i) => {
    const ez = profile.enginePositionsZ[i];
    const ey = profile.enginePositionsY[i];
    [-1, 1].forEach((side) => {
      const eng = createTurbofanEngine(profile, wingMat, darkMetalMat, goldTrimMat);
      eng.position.set(side * ex, ey, ez);
      root.add(eng);
    });
  });

  // 6. Nose & Main Multi-Wheel Landing Gear
  const noseGear = createLandingGearBogie(2, profile.gearHeight, strutMat, tireMat);
  noseGear.position.set(0, -profile.fuselageRadiusY * 0.72, -halfLen * 0.74);
  root.add(noseGear);

  [-1, 1].forEach((side) => {
    const mainGear = createLandingGearBogie(
      profile.mainGearWheelsPerBogie,
      profile.gearHeight,
      strutMat,
      tireMat
    );
    mainGear.position.set(
      side * Math.max(2.6, profile.fuselageRadiusX * 1.18),
      -profile.fuselageRadiusY * 0.72,
      profile.wingZOffset + 1.8
    );
    root.add(mainGear);
  });

  if (profile.hasCenterBodyGear) {
    [-1, 1].forEach((side) => {
      const centerBogie = createLandingGearBogie(
        profile.key === 'airbus-a380-800' ? 6 : 4,
        profile.gearHeight,
        strutMat,
        tireMat
      );
      centerBogie.position.set(
        side * 1.3,
        -profile.fuselageRadiusY * 0.76,
        profile.wingZOffset + 3.4
      );
      root.add(centerBogie);
    });
  }

  // Lift entire aircraft so tires kiss Y = 0 apron surface cleanly
  const tireBottomY = -profile.fuselageRadiusY * 0.72 - profile.gearHeight;
  root.position.y = -tireBottomY;

  return { group: root, profile };
}
