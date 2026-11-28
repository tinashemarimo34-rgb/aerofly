import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import {
  Eye,
  EyeOff,
  Compass,
  Navigation,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Sparkles,
  Check,
  Plane,
  ArrowRight,
  X,
  RotateCcw,
  Armchair,
  DoorOpen,
  RotateCw,
  Download,
} from 'lucide-react';
import type { AircraftConfiguration, CabinClass, Seat } from '../types/aerofly.ts';
import { SeatLegend } from './SeatLegend.tsx';
import {
  buildRealisticAircraftExterior,
  resolveExteriorProfile,
  type ExteriorPreset,
} from '../three/aircraftModels.ts';

interface Cabin3DViewerProps {
  configuration: AircraftConfiguration;
  allConfigurations: AircraftConfiguration[];
  seats: Seat[];
  selectedSeatIds: string[];
  activePassengerIndex: number;
  passengerCount: number;
  targetCabinClass: CabinClass;
  onSelectSeat: (seat: Seat) => void;
  onDeselectSeat: (seatId: string) => void;
  onActivePassengerChange: (idx: number) => void;
  flightNumber?: string;
  aircraftRegistration?: string;
  previewModelId: string | null;
  onSwitchPreviewModel: (configId: string | null) => void;
  lockSecondsLeft: number | null;
  initialViewMode?: 'exterior' | 'interior';
}

type ViewMode = 'exterior' | 'interior';
type CabinCameraPreset = 'overview' | 'aisle' | 'top';
type VisualSeatCategory = 'selected' | 'occupied' | 'special' | 'available' | 'restricted';

const COLOR_AVAILABLE = 0x16a34a; // Green
const COLOR_SPECIAL = 0xeab308; // Gold / Yellow
const COLOR_OCCUPIED = 0xdc2626; // Red
const COLOR_SELECTED = 0x2563eb; // Blue
const COLOR_RESTRICTED = 0x64748b; // Slate Grey

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createSeatLabelTexture(
  label: string,
  bgHex: string,
  textHex = '#FFFFFF',
  maxAnisotropy = 4
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 128, 64);

  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 120, 56);

  ctx.fillStyle = textHex;
  ctx.font = '700 30px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 64, 34);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createCarpetTexture(maxAnisotropy = 4): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0c1b36';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = 'rgba(200, 162, 77, 0.08)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 256; i += 16) {
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 24);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createApronTexture(maxAnisotropy = 4): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#060d1c';
  ctx.fillRect(0, 0, 512, 512);

  // Tarmac radial grid & taxiway centerline
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 512; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(200, 162, 77, 0.35)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(256, 0);
  ctx.lineTo(256, 512);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createSkyWindowTexture(maxAnisotropy = 4): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 192);
  grad.addColorStop(0, '#0f2447');
  grad.addColorStop(0.55, '#2b588c');
  grad.addColorStop(0.85, '#c89b6e');
  grad.addColorStop(1, '#e6c594');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 192);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function getSeatVisualCategory(seat: Seat, selectedIds: Set<string>): VisualSeatCategory {
  if (selectedIds.has(seat.id)) return 'selected';
  if (seat.status === 'restricted') return 'restricted';
  if (seat.status === 'occupied' || seat.status === 'locked') return 'occupied';
  if (
    seat.extra_charge > 0 ||
    seat.cabin_class !== 'Economy' ||
    seat.seat_type !== 'Standard'
  ) {
    return 'special';
  }
  return 'available';
}

function getCategoryHex(cat: VisualSeatCategory): number {
  switch (cat) {
    case 'selected':
      return COLOR_SELECTED;
    case 'occupied':
      return COLOR_OCCUPIED;
    case 'special':
      return COLOR_SPECIAL;
    case 'restricted':
      return COLOR_RESTRICTED;
    case 'available':
      return COLOR_AVAILABLE;
  }
}

function getCategoryCssHex(cat: VisualSeatCategory): string {
  switch (cat) {
    case 'selected':
      return '#1d4ed8';
    case 'occupied':
      return '#b91c1c';
    case 'special':
      return '#ca8a04';
    case 'restricted':
      return '#475569';
    case 'available':
      return '#15803d';
  }
}

export const Cabin3DViewer: React.FC<Cabin3DViewerProps> = ({
  configuration,
  allConfigurations,
  seats,
  selectedSeatIds,
  activePassengerIndex,
  passengerCount,
  targetCabinClass,
  onSelectSeat,
  onDeselectSeat,
  onActivePassengerChange,
  flightNumber,
  aircraftRegistration,
  previewModelId,
  onSwitchPreviewModel,
  lockSecondsLeft,
  initialViewMode = 'interior',
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>(initialViewMode);
  const [exportingGlb, setExportingGlb] = useState(false);
  const [exteriorPreset, setExteriorPreset] = useState<ExteriorPreset>('orbit360');
  const [autoRotateExterior, setAutoRotateExterior] = useState(false);
  const [hudCollapsed, setHudCollapsed] = useState(false);
  const [cabinPreset, setCabinPreset] = useState<CabinCameraPreset>('overview');
  const [activeCabinSection, setActiveCabinSection] = useState<CabinClass>(targetCabinClass);

  const [hoveredSeat, setHoveredSeat] = useState<{
    seat: Seat;
    screenX: number;
    screenY: number;
  } | null>(null);
  const [inspectedSeat, setInspectedSeat] = useState<Seat | null>(null);
  const [occupiedModalSeat, setOccupiedModalSeat] = useState<Seat | null>(null);
  const [showNearbyList, setShowNearbyList] = useState(false);

  const isPreviewMode = Boolean(previewModelId && previewModelId !== configuration.id);
  const exteriorProfile = useMemo(() => resolveExteriorProfile(configuration), [configuration]);
  const availableSections = useMemo(
    () => configuration.sections.map((s) => s.cabinClass),
    [configuration.sections]
  );

  // Refs synced to render loop
  const viewModeRef = useRef<ViewMode>(viewMode);
  viewModeRef.current = viewMode;
  const autoRotateRef = useRef<boolean>(autoRotateExterior);
  autoRotateRef.current = autoRotateExterior;

  const seatsRef = useRef<Seat[]>(seats);
  seatsRef.current = seats;
  const selectedIdsRef = useRef<Set<string>>(new Set(selectedSeatIds));
  selectedIdsRef.current = new Set(selectedSeatIds);

  const seatMeshMapRef = useRef<
    Map<
      string,
      {
        group: THREE.Group;
        cushionMat: THREE.MeshStandardMaterial;
        badgeMat: THREE.MeshBasicMaterial;
        hitMesh: THREE.Mesh;
        seat: Seat;
      }
    >
  >(new Map());

  const sceneRef = useRef<THREE.Scene | null>(null);
  const exteriorRootRef = useRef<THREE.Group | null>(null);
  const cabinRootRef = useRef<THREE.Group | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const requestRenderRef = useRef<() => void>(() => {});
  const cameraTransitionRef = useRef<{
    active: boolean;
    pos: THREE.Vector3;
    target: THREE.Vector3;
  }>({
    active: false,
    pos: new THREE.Vector3(0, 7, 16),
    target: new THREE.Vector3(0, 0.8, 0),
  });

  const onSeatClickCallbackRef = useRef<(seat: Seat) => void>(() => {});

  const flyToSeat = useCallback((seat: Seat) => {
    const cam = cameraRef.current;
    const controls = controlsRef.current;
    if (!cam || !controls) return;
    cameraTransitionRef.current = {
      active: true,
      pos: new THREE.Vector3(seat.x_pos * 0.65, 2.75, seat.z_pos + 3.4),
      target: new THREE.Vector3(seat.x_pos, 0.65, seat.z_pos),
    };
    requestRenderRef.current();
  }, []);

  const applyExteriorPreset = useCallback(
    (preset: ExteriorPreset) => {
      setExteriorPreset(preset);
      const len = exteriorProfile.lengthM;
      const span = exteriorProfile.wingspanM;
      const h = exteriorProfile.tailHeight;
      const dist = Math.max(len, span) * 0.92;

      const presets: Record<ExteriorPreset, { pos: THREE.Vector3; target: THREE.Vector3 }> = {
        orbit360: {
          pos: new THREE.Vector3(dist * 0.66, dist * 0.28, -dist * 0.62),
          target: new THREE.Vector3(0, h * 0.32, 0),
        },
        front: {
          pos: new THREE.Vector3(0.01, h * 0.42, -dist * 0.85),
          target: new THREE.Vector3(0, h * 0.32, 0),
        },
        port: {
          pos: new THREE.Vector3(-dist * 0.88, h * 0.36, 0),
          target: new THREE.Vector3(0, h * 0.32, 0),
        },
        starboard: {
          pos: new THREE.Vector3(dist * 0.88, h * 0.36, 0),
          target: new THREE.Vector3(0, h * 0.32, 0),
        },
        rear: {
          pos: new THREE.Vector3(dist * 0.16, h * 0.52, dist * 0.88),
          target: new THREE.Vector3(0, h * 0.35, 0),
        },
        top: {
          pos: new THREE.Vector3(0.01, dist * 1.08, 0.01),
          target: new THREE.Vector3(0, 2, 0),
        },
        wings: {
          pos: new THREE.Vector3(span * 0.56, h * 0.62, exteriorProfile.wingZOffset + 8),
          target: new THREE.Vector3(span * 0.22, h * 0.24, exteriorProfile.wingZOffset + 1.5),
        },
        engines: {
          pos: new THREE.Vector3(
            (exteriorProfile.enginePositionsX[0] || 6) + 6.5,
            h * 0.25,
            (exteriorProfile.enginePositionsZ[0] || -2.5) - 6.5
          ),
          target: new THREE.Vector3(
            exteriorProfile.enginePositionsX[0] || 6,
            h * 0.2,
            exteriorProfile.enginePositionsZ[0] || -2.5
          ),
        },
        gear: {
          pos: new THREE.Vector3(dist * 0.26, 0.85, exteriorProfile.wingZOffset + 7.5),
          target: new THREE.Vector3(0, 0.2, exteriorProfile.wingZOffset + 1.5),
        },
      };

      const chosen = presets[preset];
      cameraTransitionRef.current = {
        active: true,
        pos: chosen.pos,
        target: chosen.target,
      };
      requestRenderRef.current();
    },
    [exteriorProfile]
  );

  const handleExportGlb = useCallback(() => {
    const extRoot = exteriorRootRef.current;
    if (!extRoot || exportingGlb) return;
    setExportingGlb(true);
    try {
      const exporter = new GLTFExporter();
      exporter.parse(
        extRoot,
        (result) => {
          const blob =
            result instanceof ArrayBuffer
              ? new Blob([result], { type: 'model/gltf-binary' })
              : new Blob([JSON.stringify(result)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          const safeName = configuration.model.toLowerCase().replace(/[^a-z0-9]+/g, '-');
          a.download = `aerofly-${safeName}.${result instanceof ArrayBuffer ? 'glb' : 'gltf'}`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 1500);
          setExportingGlb(false);
        },
        () => {
          setExportingGlb(false);
        },
        { binary: true }
      );
    } catch {
      setExportingGlb(false);
    }
  }, [configuration.model, exportingGlb]);

  const applyCabinPreset = useCallback(
    (preset: CabinCameraPreset) => {
      setCabinPreset(preset);
      const len = configuration.cabin_length || 30;
      const wid = configuration.cabin_width || 6;
      const presets: Record<CabinCameraPreset, { pos: THREE.Vector3; target: THREE.Vector3 }> = {
        overview: {
          pos: new THREE.Vector3(wid * 1.35, 8.2, len * 0.42),
          target: new THREE.Vector3(0, 0.7, -1.5),
        },
        aisle: {
          pos: new THREE.Vector3(0, 1.55, len * 0.42),
          target: new THREE.Vector3(0, 1.15, -len * 0.25),
        },
        top: {
          pos: new THREE.Vector3(0.01, len * 0.78, 0.01),
          target: new THREE.Vector3(0, 0.4, 0),
        },
      };
      const chosen = presets[preset];
      cameraTransitionRef.current = {
        active: true,
        pos: chosen.pos,
        target: chosen.target,
      };
      requestRenderRef.current();
    },
    [configuration.cabin_length, configuration.cabin_width]
  );

  const flyToCabinSection = useCallback(
    (cabin: CabinClass) => {
      setActiveCabinSection(cabin);
      if (viewMode !== 'interior') {
        setViewMode('interior');
      }
      const sectionSeats = seatsRef.current.filter((s) => s.cabin_class === cabin);
      if (sectionSeats.length === 0) {
        applyCabinPreset('overview');
        return;
      }
      const zs = sectionSeats.map((s) => s.z_pos);
      const minZ = Math.min(...zs);
      const maxZ = Math.max(...zs);
      const midZ = (minZ + maxZ) / 2;
      const wid = configuration.cabin_width || 6;

      cameraTransitionRef.current = {
        active: true,
        pos: new THREE.Vector3(wid * 0.72, cabin === 'VIP Suite' || cabin === 'First' ? 3.1 : 3.9, maxZ + 3.2),
        target: new THREE.Vector3(0, 0.75, midZ),
      };
      requestRenderRef.current();
    },
    [applyCabinPreset, configuration.cabin_width, viewMode]
  );

  const nudgeAisle = useCallback(
    (dz: number) => {
      const cam = cameraRef.current;
      const controls = controlsRef.current;
      if (!cam || !controls) return;
      const limit = (configuration.cabin_length || 30) * 0.55;
      const nextZ = THREE.MathUtils.clamp(controls.target.z + dz, -limit, limit);
      const deltaZ = nextZ - controls.target.z;
      cameraTransitionRef.current = {
        active: true,
        pos: new THREE.Vector3(cam.position.x, cam.position.y, cam.position.z + deltaZ),
        target: new THREE.Vector3(controls.target.x, controls.target.y, nextZ),
      };
      requestRenderRef.current();
    },
    [configuration.cabin_length]
  );

  onSeatClickCallbackRef.current = (clickedSeat: Seat) => {
    if (viewModeRef.current !== 'interior') return;
    const latest = seatsRef.current.find((s) => s.id === clickedSeat.id) || clickedSeat;
    const alreadySelectedByMe = selectedIdsRef.current.has(latest.id);

    if (
      latest.status === 'occupied' ||
      latest.status === 'restricted' ||
      (latest.status === 'locked' && !alreadySelectedByMe)
    ) {
      setInspectedSeat(null);
      setShowNearbyList(false);
      setOccupiedModalSeat(latest);
      return;
    }

    setOccupiedModalSeat(null);

    // Reversible click behavior:
    // First click on available seat -> selects & locks immediately (unless previewing a different model)
    // Second click on currently selected seat -> unselects & releases temporary reservation immediately
    if (!isPreviewMode) {
      if (alreadySelectedByMe) {
        onDeselectSeat(latest.id);
        setInspectedSeat((prev) => (prev?.id === latest.id ? null : prev));
        return;
      }
      onSelectSeat(latest);
    }
    setInspectedSeat(latest);
    flyToSeat(latest);
  };

  // Nearby available seats helper for Occupied/Restricted Seat popup
  const nearbyAvailableSeats = useMemo(() => {
    if (!occupiedModalSeat) return [];
    return seats
      .filter(
        (s) =>
          s.status === 'available' &&
          s.cabin_class === occupiedModalSeat.cabin_class &&
          s.id !== occupiedModalSeat.id
      )
      .map((s) => ({
        seat: s,
        dist: Math.hypot(s.x_pos - occupiedModalSeat.x_pos, s.z_pos - occupiedModalSeat.z_pos),
      }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 5)
      .map((item) => item.seat);
  }, [occupiedModalSeat, seats]);

  const handleAutoFindClosest = useCallback(() => {
    if (!occupiedModalSeat) return;
    const pool =
      nearbyAvailableSeats.length > 0
        ? nearbyAvailableSeats
        : seats
            .filter((s) => s.status === 'available')
            .map((s) => ({
              seat: s,
              dist: Math.hypot(s.x_pos - occupiedModalSeat.x_pos, s.z_pos - occupiedModalSeat.z_pos),
            }))
            .sort((a, b) => a.dist - b.dist)
            .map((i) => i.seat);

    if (pool.length > 0) {
      const closest = pool[0];
      setOccupiedModalSeat(null);
      setShowNearbyList(false);
      setInspectedSeat(closest);
      flyToSeat(closest);
    }
  }, [occupiedModalSeat, nearbyAvailableSeats, seats, flyToSeat]);

  // 1. Initialize Three.js Renderer, Scene, PMREM Studio Rig, and OrbitControls ONCE
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('3D WebGL context could not be initialized on this device.');
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 540);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060e1e);
    scene.fog = new THREE.FogExp2(0x060e1e, 0.0045);
    sceneRef.current = scene;

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      45,
      (container.clientWidth || 800) / (container.clientHeight || 540),
      0.1,
      450
    );
    camera.position.set(8.5, 8.2, 14);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 2.0;
    controls.maxDistance = 160;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.target.set(0, 0.7, -1.5);
    controls.update();
    controlsRef.current = controls;

    // 3-Point Studio Hangar Lighting
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.9);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff7e6, 1.55);
    keyLight.position.set(28, 42, 24);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -45;
    keyLight.shadow.camera.right = 45;
    keyLight.shadow.camera.top = 45;
    keyLight.shadow.camera.bottom = -45;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.8);
    rimLight.position.set(-28, 20, -32);
    scene.add(rimLight);

    const exteriorRoot = new THREE.Group();
    scene.add(exteriorRoot);
    exteriorRootRef.current = exteriorRoot;

    const cabinRoot = new THREE.Group();
    scene.add(cabinRoot);
    cabinRootRef.current = cabinRoot;

    // Apron / Hangar Tarmac Ground Plane
    const apronTex = createApronTexture(renderer.capabilities.getMaxAnisotropy());
    const groundGeo = new THREE.PlaneGeometry(360, 360);
    const groundMat = new THREE.MeshStandardMaterial({
      map: apronTex,
      roughness: 0.88,
      metalness: 0.12,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.85;
    ground.receiveShadow = !isSoftwareGl;
    scene.add(ground);

    // Paced on-demand renderer (Software WebGL safe)
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    }

    function requestRender() {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        renderDirty = false;
        const now = performance.now();
        const delta = Math.min((now - lastTime) / 1000, 0.1);
        lastTime = now;

        let needsMore = false;
        if (cameraTransitionRef.current.active) {
          const t = cameraTransitionRef.current;
          if (isSoftwareGl) {
            camera.position.copy(t.pos);
            controls.target.copy(t.target);
            t.active = false;
          } else {
            const lambda = 7.2;
            camera.position.x = THREE.MathUtils.damp(camera.position.x, t.pos.x, lambda, delta);
            camera.position.y = THREE.MathUtils.damp(camera.position.y, t.pos.y, lambda, delta);
            camera.position.z = THREE.MathUtils.damp(camera.position.z, t.pos.z, lambda, delta);
            controls.target.x = THREE.MathUtils.damp(controls.target.x, t.target.x, lambda, delta);
            controls.target.y = THREE.MathUtils.damp(controls.target.y, t.target.y, lambda, delta);
            controls.target.z = THREE.MathUtils.damp(controls.target.z, t.target.z, lambda, delta);
            const dist = camera.position.distanceTo(t.pos) + controls.target.distanceTo(t.target);
            if (dist < 0.05) {
              t.active = false;
            } else {
              needsMore = true;
            }
          }
        }

        if (viewModeRef.current === 'exterior' && autoRotateRef.current && !isSoftwareGl) {
          controls.autoRotate = true;
          controls.autoRotateSpeed = 1.4;
          needsMore = true;
        } else {
          controls.autoRotate = false;
        }

        const changed = controls.update();
        if (changed && !isSoftwareGl) needsMore = true;

        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty || needsMore) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    requestRenderRef.current = requestRender;

    const onControlsStart = () => {
      cameraTransitionRef.current.active = false;
    };
    const onControlsChange = () => {
      requestRender();
    };
    controls.addEventListener('start', onControlsStart);
    controls.addEventListener('change', onControlsChange);

    // Raycasting for seat hover & click selection in Interior mode
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };
    let lastHoverTime = 0;

    const updatePointer = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (viewModeRef.current !== 'interior') {
        renderer.domElement.style.cursor = 'grab';
        setHoveredSeat(null);
        return;
      }
      const now = performance.now();
      if (now - lastHoverTime < 45) return;
      lastHoverTime = now;

      updatePointer(e);
      raycaster.setFromCamera(pointer, camera);
      const hitMeshes = Array.from(seatMeshMapRef.current.values()).map((v) => v.hitMesh);
      const hits = raycaster.intersectObjects(hitMeshes, false);

      if (hits.length > 0) {
        const seatId = hits[0].object.userData.seatId as string;
        const latest = seatsRef.current.find((s) => s.id === seatId);
        if (latest) {
          renderer.domElement.style.cursor = 'pointer';
          const rect = renderer.domElement.getBoundingClientRect();
          setHoveredSeat({
            seat: latest,
            screenX: e.clientX - rect.left,
            screenY: e.clientY - rect.top,
          });
          return;
        }
      }
      renderer.domElement.style.cursor = 'grab';
      setHoveredSeat(null);
    };

    const onPointerUp = (e: PointerEvent) => {
      const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (moved > 6 || viewModeRef.current !== 'interior') return;

      updatePointer(e);
      raycaster.setFromCamera(pointer, camera);
      const hitMeshes = Array.from(seatMeshMapRef.current.values()).map((v) => v.hitMesh);
      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length > 0) {
        const seatId = hits[0].object.userData.seatId as string;
        const latest = seatsRef.current.find((s) => s.id === seatId);
        if (latest) {
          onSeatClickCallbackRef.current(latest);
        }
      }
    };

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setWebglError('WebGL rendering context was interrupted. Reloading viewport...');
    };
    const onContextRestored = () => {
      setWebglError(null);
      requestRender();
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 540;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlsStart);
      controls.removeEventListener('change', onControlsChange);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      apronTex.dispose();
      groundGeo.dispose();
      groundMat.dispose();
      envTarget.dispose();
      renderer.dispose();
    };
  }, []);

  // 2. Toggle Exterior vs Interior Groups + Smooth Camera Transition
  useEffect(() => {
    const extRoot = exteriorRootRef.current;
    const cabRoot = cabinRootRef.current;
    if (!extRoot || !cabRoot) return;

    extRoot.visible = viewMode === 'exterior';
    cabRoot.visible = viewMode === 'interior';

    if (viewMode === 'exterior') {
      setHoveredSeat(null);
      setInspectedSeat(null);
      applyExteriorPreset(exteriorPreset);
    } else {
      applyCabinPreset('overview');
    }
    requestRenderRef.current();
  }, [viewMode, applyExteriorPreset, applyCabinPreset, exteriorPreset]);

  useEffect(() => {
    if (autoRotateExterior) requestRenderRef.current();
  }, [autoRotateExterior]);

  // 3. Build Exterior Aircraft Model (with optional Admin-uploaded .glb/.gltf GLTFLoader override)
  useEffect(() => {
    const extRoot = exteriorRootRef.current;
    const renderer = rendererRef.current;
    if (!extRoot || !renderer) return;

    let cancelled = false;
    const disposeObject = (grp: THREE.Object3D) => {
      grp.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material?.dispose();
        }
      });
    };

    while (extRoot.children.length > 0) {
      const child = extRoot.children[0];
      extRoot.remove(child);
      disposeObject(child);
    }

    const customUrl = configuration.specs?.custom_glb_url;
    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    const mountProceduralExterior = () => {
      const { group } = buildRealisticAircraftExterior(configuration, maxAniso);
      group.position.y -= 0.85;
      extRoot.add(group);
      requestRenderRef.current();
    };

    if (customUrl) {
      const loader = new GLTFLoader();
      loader.load(
        customUrl,
        (gltf) => {
          if (cancelled) return;
          const model = gltf.scene;
          const box = new THREE.Box3().setFromObject(model);
          const size = new THREE.Vector3();
          box.getSize(size);
          const maxDim = Math.max(size.x, size.y, size.z) || 1;
          const targetLen = exteriorProfile.lengthM;
          const scale = targetLen / maxDim;
          model.scale.setScalar(scale);

          const scaledBox = new THREE.Box3().setFromObject(model);
          const center = new THREE.Vector3();
          scaledBox.getCenter(center);
          model.position.set(-center.x, -scaledBox.min.y - 0.85, -center.z);
          extRoot.add(model);
          requestRenderRef.current();
        },
        undefined,
        () => {
          if (!cancelled) mountProceduralExterior();
        }
      );
    } else {
      mountProceduralExterior();
    }

    return () => {
      cancelled = true;
    };
  }, [configuration, exteriorProfile.lengthM]);

  // 4. Build Composite 3D Interior Cabin Architecture & 5-Class Seat Geometries
  const seatTopologyKey = useMemo(
    () => `${configuration.id}:${seats.length}:${seats[0]?.flight_id || ''}`,
    [configuration.id, seats]
  );

  useEffect(() => {
    const cabinRoot = cabinRootRef.current;
    const renderer = rendererRef.current;
    if (!cabinRoot || !renderer) return;

    const disposeGroup = (grp: THREE.Object3D) => {
      grp.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material?.dispose();
        }
      });
    };
    while (cabinRoot.children.length > 0) {
      const child = cabinRoot.children[0];
      cabinRoot.remove(child);
      disposeGroup(child);
    }
    seatMeshMapRef.current.clear();

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const cabinW = configuration.cabin_width || 6.4;
    const cabinL = configuration.cabin_length || 32;
    const halfW = cabinW / 2;
    const halfL = cabinL / 2;

    const carpetTex = createCarpetTexture(maxAniso);
    const skyTex = createSkyWindowTexture(maxAniso);

    const floorMat = new THREE.MeshStandardMaterial({
      map: carpetTex,
      roughness: 0.85,
      metalness: 0.05,
    });
    const fuselageOuterMat = new THREE.MeshPhysicalMaterial({
      color: 0xe2e8f0,
      metalness: 0.35,
      roughness: 0.3,
      clearcoat: 0.4,
    });
    const wallInnerMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.65,
      metalness: 0.08,
    });
    const goldTrimMat = new THREE.MeshPhysicalMaterial({
      color: 0xc8a24d,
      metalness: 0.9,
      roughness: 0.22,
    });
    const walnutMat = new THREE.MeshStandardMaterial({
      color: 0x3b2416,
      roughness: 0.42,
      metalness: 0.12,
    });
    const binMat = new THREE.MeshStandardMaterial({
      color: 0xdbeafe,
      roughness: 0.45,
      metalness: 0.15,
    });
    const galleyMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.4,
      metalness: 0.45,
    });
    const shellDarkMat = new THREE.MeshStandardMaterial({
      color: 0x0b1a33,
      roughness: 0.48,
      metalness: 0.35,
    });
    const windowGlassMat = new THREE.MeshStandardMaterial({
      map: skyTex,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.18,
      roughness: 0.1,
      metalness: 0.2,
    });

    // Main Cabin Floor
    const floorMesh = new THREE.Mesh(new THREE.BoxGeometry(cabinW, 0.22, cabinL + 3), floorMat);
    floorMesh.position.set(0, -0.11, 0);
    floorMesh.receiveShadow = true;
    cabinRoot.add(floorMesh);

    // Subtle fuselage lower curvature cradle
    const bellyGeo = new THREE.CylinderGeometry(
      cabinW * 0.56,
      cabinW * 0.56,
      cabinL + 3.2,
      28,
      1,
      false,
      Math.PI * 0.5,
      Math.PI
    );
    bellyGeo.rotateZ(Math.PI / 2);
    bellyGeo.rotateY(Math.PI / 2);
    const bellyMesh = new THREE.Mesh(bellyGeo, fuselageOuterMat);
    bellyMesh.position.set(0, 0.15, 0);
    cabinRoot.add(bellyMesh);

    // Nose & Tail tapered caps
    const noseCone = new THREE.Mesh(new THREE.ConeGeometry(cabinW * 0.54, 4.8, 24), fuselageOuterMat);
    noseCone.rotation.x = -Math.PI / 2;
    noseCone.position.set(0, 0.35, -halfL - 3.6);
    cabinRoot.add(noseCone);

    const tailCone = new THREE.Mesh(new THREE.ConeGeometry(cabinW * 0.54, 5.0, 24), fuselageOuterMat);
    tailCone.rotation.x = Math.PI / 2;
    tailCone.position.set(0, 0.45, halfL + 3.8);
    cabinRoot.add(tailCone);

    // Sidewalls, Cove Lighting, Overhead Bins & Windows
    const wallHeight = 2.15;
    [-1, 1].forEach((side) => {
      const wallX = side * (halfW - 0.05);

      const lowerWall = new THREE.Mesh(new THREE.BoxGeometry(0.14, wallHeight, cabinL + 2.2), wallInnerMat);
      lowerWall.position.set(wallX, wallHeight / 2, 0);
      cabinRoot.add(lowerWall);

      const coveStrip = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.07, cabinL + 1.8),
        new THREE.MeshStandardMaterial({
          color: 0xe2c77d,
          emissive: 0xc8a24d,
          emissiveIntensity: 0.48,
          roughness: 0.3,
        })
      );
      coveStrip.position.set(wallX - side * 0.08, 2.08, 0);
      cabinRoot.add(coveStrip);

      // Overhead luggage storage compartments (open-top cutaway)
      const binMesh = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.46, cabinL - 0.6), binMat);
      binMesh.position.set(wallX - side * 0.33, 2.28, 0);
      cabinRoot.add(binMesh);

      const binTrim = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, cabinL - 0.6), goldTrimMat);
      binTrim.position.set(wallX - side * 0.65, 2.07, 0);
      cabinRoot.add(binTrim);

      // Windows
      const windowCount = Math.floor(cabinL / 1.25);
      for (let w = 0; w < windowCount; w++) {
        const wz = -halfL + 1.4 + w * 1.25;
        const frame = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.5, 0.34), shellDarkMat);
        frame.position.set(wallX - side * 0.03, 1.2, wz);
        cabinRoot.add(frame);

        const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.42), windowGlassMat);
        pane.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
        pane.position.set(wallX - side * 0.115, 1.2, wz);
        cabinRoot.add(pane);
      }
    });

    // Forward & Aft Galley + Lavatory Monuments
    [-halfL - 0.7, halfL + 0.7].forEach((mz) => {
      [-1, 1].forEach((side) => {
        const monW = cabinW * 0.28;
        const mon = new THREE.Mesh(new THREE.BoxGeometry(monW, 1.95, 1.1), galleyMat);
        mon.position.set(side * (halfW - monW / 2 - 0.16), 0.98, mz);
        cabinRoot.add(mon);

        const counterTrim = new THREE.Mesh(new THREE.BoxGeometry(monW, 0.06, 1.12), goldTrimMat);
        counterTrim.position.set(side * (halfW - monW / 2 - 0.16), 1.96, mz);
        cabinRoot.add(counterTrim);
      });
    });

    // Twin-aisle vs single-aisle runners
    const ecoSec = configuration.sections.find((s) => s.cabinClass === 'Economy');
    const isTwinAisle = (ecoSec?.aisleAfterIndices.length || 1) >= 2;
    const aisleXs = isTwinAisle ? [-cabinW * 0.19, cabinW * 0.19] : [0];

    aisleXs.forEach((ax) => {
      const runner = new THREE.Mesh(
        new THREE.PlaneGeometry(0.6, cabinL + 1),
        new THREE.MeshStandardMaterial({
          color: 0x0f2547,
          roughness: 0.8,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        })
      );
      runner.rotation.x = -Math.PI / 2;
      runner.position.set(ax, 0.015, 0);
      cabinRoot.add(runner);

      [-0.29, 0.29].forEach((offset) => {
        const strip = new THREE.Mesh(
          new THREE.PlaneGeometry(0.025, cabinL + 0.2),
          new THREE.MeshBasicMaterial({ color: 0xc8a24d })
        );
        strip.rotation.x = -Math.PI / 2;
        strip.position.set(ax + offset, 0.022, 0);
        cabinRoot.add(strip);
      });
    });

    // Cabin Bulkheads + Mid-cabin Lavatory/Galley Dividers
    for (let i = 1; i < configuration.sections.length; i++) {
      const prevSec = configuration.sections[i - 1];
      const nextSec = configuration.sections[i];
      const prevSeats = seatsRef.current.filter((s) => s.row_num === prevSec.endRow);
      const nextSeats = seatsRef.current.filter((s) => s.row_num === nextSec.startRow);
      if (prevSeats.length > 0 && nextSeats.length > 0) {
        const z = (prevSeats[0].z_pos + nextSeats[0].z_pos) / 2;
        [-1, 1].forEach((side) => {
          const panelW = isTwinAisle ? cabinW * 0.26 : cabinW * 0.36;
          const panel = new THREE.Mesh(new THREE.BoxGeometry(panelW, 1.9, 0.1), walnutMat);
          panel.position.set(side * (halfW - panelW / 2 - 0.1), 0.96, z);
          cabinRoot.add(panel);

          const trim = new THREE.Mesh(new THREE.BoxGeometry(panelW, 0.06, 0.12), goldTrimMat);
          trim.position.set(side * (halfW - panelW / 2 - 0.1), 1.92, z);
          cabinRoot.add(trim);
        });
      }
    }

    // Emergency Exit Row Markers
    configuration.exit_rows.forEach((exitRow) => {
      const rowSeat = seatsRef.current.find((s) => s.row_num === exitRow);
      if (!rowSeat) return;
      [-1, 1].forEach((side) => {
        const exitSign = new THREE.Mesh(
          new THREE.BoxGeometry(0.08, 0.18, 0.42),
          new THREE.MeshBasicMaterial({ color: 0xef4444 })
        );
        exitSign.position.set(side * (halfW - 0.14), 1.85, rowSeat.z_pos - 0.35);
        cabinRoot.add(exitSign);
      });
    });

    // Shared Geometries for all 5 cabin classes
    const ecoCushionGeo = new THREE.BoxGeometry(0.42, 0.11, 0.44);
    const ecoBackGeo = new THREE.BoxGeometry(0.41, 0.62, 0.1);
    const ecoArmGeo = new THREE.BoxGeometry(0.05, 0.06, 0.36);

    const premCushionGeo = new THREE.BoxGeometry(0.5, 0.12, 0.52);
    const premBackGeo = new THREE.BoxGeometry(0.48, 0.68, 0.12);

    const bizShellGeo = new THREE.BoxGeometry(0.74, 0.96, 0.96);
    const bizCushionGeo = new THREE.BoxGeometry(0.54, 0.14, 0.66);
    const bizBackGeo = new THREE.BoxGeometry(0.52, 0.72, 0.14);

    const firstShellGeo = new THREE.BoxGeometry(0.94, 1.14, 1.3);
    const firstCushionGeo = new THREE.BoxGeometry(0.68, 0.16, 0.82);
    const firstBackGeo = new THREE.BoxGeometry(0.66, 0.84, 0.16);

    const vipCushionGeo = new THREE.BoxGeometry(0.84, 0.18, 1.05);
    const vipBackGeo = new THREE.BoxGeometry(0.82, 0.88, 0.18);

    const badgePlaneGeo = new THREE.PlaneGeometry(0.34, 0.17);
    const hitGeo = new THREE.BoxGeometry(0.66, 1.15, 0.76);
    const hitMatInvisible = new THREE.MeshBasicMaterial({ visible: false });

    const screenGlowMat = new THREE.MeshBasicMaterial({ color: 0x1e3a8a });

    const selectedSet = selectedIdsRef.current;
    for (const seat of seatsRef.current) {
      const cat = getSeatVisualCategory(seat, selectedSet);
      const seatGroup = new THREE.Group();
      seatGroup.position.set(seat.x_pos, 0, seat.z_pos);

      const cushionMat = new THREE.MeshStandardMaterial({
        color: getCategoryHex(cat),
        roughness: 0.46,
        metalness: 0.18,
      });

      let badgeY = 0.9;
      let badgeZ = 0.21;

      if (seat.cabin_class === 'VIP Suite') {
        // Enclosed AEROFLY VIP Private Suite with perimeter walls, screen, sconce & bed ottoman
        const suiteWallBack = new THREE.Mesh(new THREE.BoxGeometry(1.26, 1.32, 0.08), walnutMat);
        suiteWallBack.position.set(0, 0.66, 0.76);
        seatGroup.add(suiteWallBack);

        [-0.61, 0.61].forEach((wx) => {
          const sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.32, 1.56), walnutMat);
          sideWall.position.set(wx, 0.66, 0);
          sideWall.castShadow = true;
          seatGroup.add(sideWall);

          const goldCap = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.045, 1.58), goldTrimMat);
          goldCap.position.set(wx, 1.33, 0);
          seatGroup.add(goldCap);
        });

        const cushion = new THREE.Mesh(vipCushionGeo, cushionMat);
        cushion.position.set(0, 0.36, 0.08);
        seatGroup.add(cushion);

        const backrest = new THREE.Mesh(vipBackGeo, cushionMat);
        backrest.position.set(0, 0.76, 0.54);
        backrest.rotation.x = 0.14;
        seatGroup.add(backrest);

        const bedOttoman = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.32, 0.44), cushionMat);
        bedOttoman.position.set(0, 0.24, -0.54);
        seatGroup.add(bedOttoman);

        const tvScreen = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.38, 0.04), screenGlowMat);
        tvScreen.position.set(0, 0.84, -0.74);
        seatGroup.add(tvScreen);

        badgeY = 1.36;
        badgeZ = 0.54;
      } else if (seat.cabin_class === 'First') {
        const suiteShell = new THREE.Mesh(firstShellGeo, shellDarkMat);
        suiteShell.position.set(0, 0.57, 0);
        suiteShell.castShadow = true;
        seatGroup.add(suiteShell);

        const goldRim = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.04, 1.32), goldTrimMat);
        goldRim.position.set(0, 1.14, 0);
        seatGroup.add(goldRim);

        const cushion = new THREE.Mesh(firstCushionGeo, cushionMat);
        cushion.position.set(0, 0.36, 0.06);
        seatGroup.add(cushion);

        const backrest = new THREE.Mesh(firstBackGeo, cushionMat);
        backrest.position.set(0, 0.72, 0.44);
        backrest.rotation.x = 0.14;
        seatGroup.add(backrest);

        const ottoman = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.28, 0.28), cushionMat);
        ottoman.position.set(0, 0.22, -0.46);
        seatGroup.add(ottoman);

        badgeY = 1.18;
        badgeZ = 0.44;
      } else if (seat.cabin_class === 'Business') {
        const podShell = new THREE.Mesh(bizShellGeo, shellDarkMat);
        podShell.position.set(0, 0.48, 0);
        podShell.castShadow = true;
        seatGroup.add(podShell);

        const cushion = new THREE.Mesh(bizCushionGeo, cushionMat);
        cushion.position.set(0, 0.34, 0.04);
        seatGroup.add(cushion);

        const backrest = new THREE.Mesh(bizBackGeo, cushionMat);
        backrest.position.set(0, 0.66, 0.32);
        backrest.rotation.x = 0.15;
        seatGroup.add(backrest);

        const trim = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.03, 0.98), goldTrimMat);
        trim.position.set(0, 0.97, 0);
        seatGroup.add(trim);

        badgeY = 1.03;
        badgeZ = 0.34;
      } else if (seat.cabin_class === 'Premium Economy') {
        const basePedestal = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.25, 0.34), shellDarkMat);
        basePedestal.position.set(0, 0.12, 0);
        seatGroup.add(basePedestal);

        const cushion = new THREE.Mesh(premCushionGeo, cushionMat);
        cushion.position.set(0, 0.29, 0);
        cushion.castShadow = true;
        seatGroup.add(cushion);

        const legRest = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.07, 0.24), cushionMat);
        legRest.position.set(0, 0.18, -0.31);
        legRest.rotation.x = -0.35;
        seatGroup.add(legRest);

        const backrest = new THREE.Mesh(premBackGeo, cushionMat);
        backrest.position.set(0, 0.62, 0.22);
        backrest.rotation.x = 0.14;
        backrest.castShadow = true;
        seatGroup.add(backrest);

        [-0.27, 0.27].forEach((ax) => {
          const arm = new THREE.Mesh(ecoArmGeo, shellDarkMat);
          arm.position.set(ax, 0.44, 0.02);
          seatGroup.add(arm);
        });

        badgeY = 0.98;
        badgeZ = 0.24;
      } else {
        const basePedestal = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.28), shellDarkMat);
        basePedestal.position.set(0, 0.12, 0);
        seatGroup.add(basePedestal);

        const cushion = new THREE.Mesh(ecoCushionGeo, cushionMat);
        cushion.position.set(0, 0.28, 0);
        cushion.castShadow = true;
        seatGroup.add(cushion);

        const backrest = new THREE.Mesh(ecoBackGeo, cushionMat);
        backrest.position.set(0, 0.58, 0.19);
        backrest.rotation.x = 0.12;
        backrest.castShadow = true;
        seatGroup.add(backrest);

        [-0.22, 0.22].forEach((ax) => {
          const arm = new THREE.Mesh(ecoArmGeo, shellDarkMat);
          arm.position.set(ax, 0.42, 0.02);
          seatGroup.add(arm);
        });

        badgeY = 0.93;
        badgeZ = 0.21;
      }

      const badgeTex = createSeatLabelTexture(
        seat.seat_number,
        getCategoryCssHex(cat),
        '#FFFFFF',
        maxAniso
      );
      const badgeMat = new THREE.MeshBasicMaterial({ map: badgeTex, side: THREE.DoubleSide });
      const badge = new THREE.Mesh(badgePlaneGeo, badgeMat);
      badge.position.set(0, badgeY, badgeZ);
      badge.rotation.x = -0.35;
      seatGroup.add(badge);

      const hitMesh = new THREE.Mesh(hitGeo, hitMatInvisible);
      hitMesh.position.set(0, 0.55, 0);
      hitMesh.layers.set(1);
      hitMesh.userData.seatId = seat.id;
      seatGroup.add(hitMesh);

      cabinRoot.add(seatGroup);
      seatMeshMapRef.current.set(seat.id, {
        group: seatGroup,
        cushionMat,
        badgeMat,
        hitMesh,
        seat,
      });
    }

    if (viewModeRef.current === 'interior') {
      applyCabinPreset('overview');
    } else {
      applyExteriorPreset(exteriorPreset);
    }
    requestRenderRef.current();
  }, [seatTopologyKey, configuration, applyCabinPreset, applyExteriorPreset, exteriorPreset]);

  // 5. Real-Time Seat Color Sync (5 States)
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const selectedSet = new Set(selectedSeatIds);

    for (const seat of seats) {
      const entry = seatMeshMapRef.current.get(seat.id);
      if (!entry) continue;
      entry.seat = seat;
      const cat = getSeatVisualCategory(seat, selectedSet);
      entry.cushionMat.color.setHex(getCategoryHex(cat));

      const oldTex = entry.badgeMat.map;
      entry.badgeMat.map = createSeatLabelTexture(
        seat.seat_number,
        getCategoryCssHex(cat),
        '#FFFFFF',
        maxAniso
      );
      entry.badgeMat.needsUpdate = true;
      oldTex?.dispose();
    }

    setInspectedSeat((prev) => {
      if (!prev) return null;
      return seats.find((s) => s.id === prev.id) || null;
    });

    requestRenderRef.current();
  }, [seats, selectedSeatIds]);

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div className="relative w-full h-[640px] lg:h-[720px] rounded-xl overflow-hidden border border-slate-800 bg-[#060e1e] select-none">
      {/* Isolated WebGL Mount Container */}
      <div ref={mountRef} className="w-full h-full" />

      {webglError && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#060e1e] text-slate-200 p-6">
          <div className="max-w-md text-center space-y-3">
            <AlertCircle className="w-10 h-10 text-[#C8A24D] mx-auto" />
            <h3 className="text-lg font-semibold">3D Viewport Unavailable</h3>
            <p className="text-sm text-slate-400">{webglError}</p>
          </div>
        </div>
      )}

      {/* Top Overlay: Aircraft Switcher, Exterior/Interior Switcher, & Legend */}
      <div className="absolute top-4 left-4 right-4 z-10 flex flex-wrap items-start justify-between gap-3 pointer-events-none">
        <div className="flex flex-col gap-2 pointer-events-auto max-w-full">
          <div className="flex flex-wrap items-center gap-3 bg-[#071124]/92 border border-slate-700/80 rounded-lg px-4 py-2.5 text-white">
            <div className="flex items-center gap-2">
              <Plane className="w-4 h-4 text-[#C8A24D] shrink-0" />
              <span className="text-sm font-semibold whitespace-nowrap">{configuration.model}</span>
              {flightNumber && (
                <>
                  <span className="text-slate-500" aria-hidden="true">·</span>
                  <span className="text-xs font-mono-tabular text-slate-300 whitespace-nowrap">
                    {flightNumber} {aircraftRegistration ? `(${aircraftRegistration})` : ''}
                  </span>
                </>
              )}
            </div>

            <div className="h-4 w-px bg-slate-700 hidden sm:block" />

            {/* Dual Mode Toggle: Exterior 360° vs Virtual Interior Cabin */}
            <div className="inline-flex rounded-lg bg-[#0E1F3D] p-0.5 border border-slate-700">
              <button
                type="button"
                onClick={() => setViewMode('exterior')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  viewMode === 'exterior'
                    ? 'bg-[#C8A24D] text-[#071124]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Plane className="w-3.5 h-3.5" />
                Exterior 360°
              </button>
              <button
                type="button"
                onClick={() => setViewMode('interior')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  viewMode === 'interior'
                    ? 'bg-[#C8A24D] text-[#071124]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Armchair className="w-3.5 h-3.5" />
                Interior Cabin
              </button>
            </div>

            <div className="h-4 w-px bg-slate-700 hidden sm:block" />

            <div className="flex items-center gap-2">
              <label htmlFor="aircraft-model-switcher" className="text-xs text-slate-400 whitespace-nowrap">
                Fleet Model:
              </label>
              <select
                id="aircraft-model-switcher"
                value={previewModelId || configuration.id}
                onChange={(e) => {
                  const val = e.target.value;
                  onSwitchPreviewModel(val === configuration.id ? null : val);
                }}
                className="bg-[#0E1F3D] border border-slate-700 text-xs text-white rounded px-2.5 py-1 focus:outline-none focus:border-[#C8A24D]"
              >
                {allConfigurations.map((cfg) => (
                  <option key={cfg.id} value={cfg.id}>
                    {cfg.model} ({cfg.total_capacity} seats)
                  </option>
                ))}
              </select>
              {isPreviewMode && (
                <button
                  type="button"
                  onClick={() => onSwitchPreviewModel(null)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-[#C8A24D] text-[#071124] rounded hover:bg-[#E2C77D] transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  Return to Flight Aircraft
                </button>
              )}
            </div>
          </div>

          {/* Aircraft Specification Telemetry Strip (Visible in Exterior 360° or always compact) */}
          {viewMode === 'exterior' && (
            <div className="bg-[#071124]/92 border border-slate-700/80 rounded-lg px-4 py-2 text-white flex flex-wrap items-center gap-4 text-xs">
              <div>
                <span className="text-slate-400">Length: </span>
                <span className="font-mono-tabular font-semibold">{exteriorProfile.specs.length_m} m</span>
              </div>
              <div>
                <span className="text-slate-400">Wingspan: </span>
                <span className="font-mono-tabular font-semibold">{exteriorProfile.specs.wingspan_m} m</span>
              </div>
              <div>
                <span className="text-slate-400">Range: </span>
                <span className="font-mono-tabular font-semibold">
                  {exteriorProfile.specs.range_km.toLocaleString()} km
                </span>
              </div>
              <div>
                <span className="text-slate-400">Cruise: </span>
                <span className="font-mono-tabular font-semibold">Mach {exteriorProfile.specs.cruise_mach}</span>
              </div>
              <div>
                <span className="text-slate-400">Propulsion: </span>
                <span className="font-semibold text-[#E2C77D]">{exteriorProfile.specs.engine_model}</span>
              </div>
              {configuration.specs?.custom_glb_url && (
                <span className="px-2 py-0.5 rounded bg-emerald-950 border border-emerald-700 text-emerald-300 text-[11px]">
                  Custom GLB Active
                </span>
              )}
            </div>
          )}

          {/* Cabin Section Jump Menu (Interior Mode — Shows ONLY cabins assigned to this aircraft) */}
          {viewMode === 'interior' && (
            <div className="flex flex-wrap items-center gap-1.5 bg-[#071124]/92 border border-slate-700/80 rounded-lg px-3 py-1.5 text-white w-fit">
              <span className="text-[11px] text-slate-400 mr-1 whitespace-nowrap">Cabin Sections:</span>
              {availableSections.map((cabin) => (
                <button
                  key={cabin}
                  type="button"
                  onClick={() => flyToCabinSection(cabin)}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                    activeCabinSection === cabin
                      ? 'bg-[#C8A24D] text-[#071124]'
                      : 'bg-[#0E1F3D] text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  {cabin}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Top Right: Seat Hold Timer + Color Legend (in Interior mode) or Enter Cabin CTA (in Exterior mode) */}
        <div className="flex flex-col items-end gap-2">
          {lockSecondsLeft !== null && lockSecondsLeft > 0 && (
            <div className="pointer-events-auto bg-[#071124]/95 border border-[#C8A24D]/50 rounded-lg px-3.5 py-1.5 font-mono-tabular text-xs text-[#E2C77D] font-semibold whitespace-nowrap shadow-lg">
              Seat Hold {formatTimer(lockSecondsLeft)}
            </div>
          )}
          {viewMode === 'interior' ? (
            <SeatLegend seats={seats} selectedSeatIds={selectedSeatIds} />
          ) : (
            <button
              type="button"
              onClick={() => setViewMode('interior')}
              className="pointer-events-auto inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#C8A24D] hover:bg-[#E2C77D] text-[#071124] text-xs font-semibold shadow-lg transition-colors whitespace-nowrap"
            >
              <DoorOpen className="w-4 h-4" />
              Enter Virtual Cabin &amp; Select Seats
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Hover Tooltip */}
      {viewMode === 'interior' && hoveredSeat && !occupiedModalSeat && (
        <div
          className="pointer-events-none absolute z-20 px-3 py-2 rounded-lg bg-[#071124]/95 border border-slate-700 text-xs text-white shadow-lg"
          style={{
            left: Math.min(hoveredSeat.screenX + 14, 720),
            top: Math.max(hoveredSeat.screenY - 58, 64),
          }}
        >
          <div className="flex items-center gap-2 font-semibold">
            <span className="font-mono-tabular">{hoveredSeat.seat.seat_number}</span>
            <span className="text-slate-400">·</span>
            <span>{hoveredSeat.seat.cabin_class}</span>
            <span className="text-slate-400">·</span>
            <span>{hoveredSeat.seat.seat_position}</span>
          </div>
          <div className="text-slate-300 mt-0.5 font-mono-tabular">
            {hoveredSeat.seat.status === 'restricted'
              ? 'Unavailable / Restricted Position — Click for options'
              : hoveredSeat.seat.status === 'occupied'
              ? 'Occupied — Click for nearby options'
              : hoveredSeat.seat.extra_charge > 0
              ? `+$${hoveredSeat.seat.extra_charge} · ${hoveredSeat.seat.seat_type}`
              : `Included · ${hoveredSeat.seat.legroom_inches}" legroom`}
          </div>
        </div>
      )}

      {/* Selected / Inspected Available Seat Drawer */}
      {viewMode === 'interior' && inspectedSeat && (
        <div className="absolute right-4 bottom-24 z-20 w-80 max-w-[calc(100vw-2rem)] bg-[#071124]/95 border border-slate-700 rounded-xl p-4 text-white shadow-xl">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs text-[#C8A24D] font-medium">
                {inspectedSeat.cabin_class} · {inspectedSeat.seat_type}
              </div>
              <h4 className="text-xl font-bold font-mono-tabular mt-0.5">
                Seat {inspectedSeat.seat_number}
              </h4>
            </div>
            <button
              type="button"
              onClick={() => setInspectedSeat(null)}
              aria-label="Close seat details"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 my-3 py-2.5 border-y border-slate-800 text-xs">
            <div>
              <div className="text-slate-400">Position</div>
              <div className="font-semibold mt-0.5">{inspectedSeat.seat_position}</div>
            </div>
            <div>
              <div className="text-slate-400">Legroom</div>
              <div className="font-semibold font-mono-tabular mt-0.5">{inspectedSeat.legroom_inches}"</div>
            </div>
            <div>
              <div className="text-slate-400">Seat Fee</div>
              <div className="font-semibold font-mono-tabular text-[#E2C77D] mt-0.5">
                {inspectedSeat.extra_charge > 0 ? `+$${inspectedSeat.extra_charge}` : 'Included'}
              </div>
            </div>
          </div>

          <p className="text-xs text-slate-300 leading-relaxed mb-3">
            Row {inspectedSeat.row_num} · Width {inspectedSeat.width_inches}" ·{' '}
            {inspectedSeat.deck === 'upper' ? 'Upper Deck' : 'Main Deck'}
            {configuration.exit_rows.includes(inspectedSeat.row_num)
              ? ' · Extra-clearance emergency exit row'
              : ''}
            .
          </p>

          {isPreviewMode ? (
            <div className="text-xs text-amber-300 bg-amber-950/50 border border-amber-800/60 rounded-lg p-2.5">
              You are previewing {configuration.model}. Return to your flight's aircraft to lock seats.
            </div>
          ) : selectedSeatIds.includes(inspectedSeat.id) ? (
            <div className="space-y-2">
              <div className="text-xs text-emerald-300 bg-emerald-950/50 border border-emerald-800/60 rounded-lg px-2.5 py-1.5">
                Reserved temporarily for your booking. Click the seat again or press below to release.
              </div>
              <button
                type="button"
                onClick={() => {
                  onDeselectSeat(inspectedSeat.id);
                  setInspectedSeat(null);
                }}
                className="w-full py-2.5 px-4 rounded-lg bg-slate-800 hover:bg-red-900/80 border border-slate-700 text-sm font-medium text-white transition-colors whitespace-nowrap"
              >
                Unselect &amp; Release Seat {inspectedSeat.seat_number}
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {inspectedSeat.cabin_class !== targetCabinClass && (
                <div className="text-xs text-amber-300">
                  Note: This seat is in {inspectedSeat.cabin_class} (selected fare: {targetCabinClass}).
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  onSelectSeat(inspectedSeat);
                  setInspectedSeat(null);
                }}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-blue-500 text-sm font-semibold text-white transition-colors whitespace-nowrap"
              >
                <Check className="w-4 h-4" />
                Assign to Passenger {activePassengerIndex + 1}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Occupied / Restricted Seat Recommendation Modal */}
      {occupiedModalSeat && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/75 p-4">
          <div className="w-full max-w-md bg-[#071124] border border-slate-700 rounded-xl p-6 text-white shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-red-950/80 border border-red-800 flex items-center justify-center shrink-0">
                  <AlertCircle className="w-5 h-5 text-red-400" />
                </div>
                <div>
                  <h3 className="text-base font-semibold">
                    {occupiedModalSeat.status === 'restricted'
                      ? `Seat ${occupiedModalSeat.seat_number} Is Unavailable`
                      : `Seat ${occupiedModalSeat.seat_number} Is Occupied`}
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {occupiedModalSeat.cabin_class} · {occupiedModalSeat.seat_position}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOccupiedModalSeat(null);
                  setShowNearbyList(false);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-slate-300 mt-4 leading-relaxed">
              {occupiedModalSeat.status === 'restricted'
                ? `Seat ${occupiedModalSeat.seat_number} is reserved for crew rest or restricted operational equipment.`
                : occupiedModalSeat.status === 'locked'
                ? `Seat ${occupiedModalSeat.seat_number} is temporarily held by another customer completing checkout.`
                : `Seat ${occupiedModalSeat.seat_number} has already been confirmed by another passenger on this flight.`}
            </p>

            {showNearbyList && (
              <div className="mt-4 space-y-2 max-h-48 overflow-y-auto pr-1">
                <div className="text-xs font-medium text-slate-400">
                  Closest Available Seats in {occupiedModalSeat.cabin_class}
                </div>
                {nearbyAvailableSeats.length === 0 ? (
                  <p className="text-xs text-slate-400 py-2">
                    No nearby seats remain in {occupiedModalSeat.cabin_class}.
                  </p>
                ) : (
                  nearbyAvailableSeats.map((near) => (
                    <button
                      key={near.id}
                      type="button"
                      onClick={() => {
                        setOccupiedModalSeat(null);
                        setShowNearbyList(false);
                        setInspectedSeat(near);
                        flyToSeat(near);
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-[#0E1F3D] hover:bg-slate-800 border border-slate-700 text-left transition-colors"
                    >
                      <div>
                        <span className="font-mono-tabular font-semibold text-sm text-white">
                          Seat {near.seat_number}
                        </span>
                        <span className="text-xs text-slate-400 ml-2">
                          {near.seat_position} · {near.legroom_inches}" legroom
                        </span>
                      </div>
                      <span className="text-xs font-mono-tabular text-[#E2C77D]">
                        {near.extra_charge > 0 ? `+$${near.extra_charge}` : 'Included'}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}

            <div className="mt-5 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={handleAutoFindClosest}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#C8A24D] hover:bg-[#E2C77D] text-[#071124] text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <Sparkles className="w-4 h-4" />
                Automatically Find Closest Available Seat
              </button>
              <button
                type="button"
                onClick={() => setShowNearbyList((v) => !v)}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#0E1F3D] hover:bg-slate-800 border border-slate-700 text-sm font-medium text-white transition-colors whitespace-nowrap"
              >
                <ArrowRight className="w-4 h-4" />
                {showNearbyList ? 'Hide Nearby Seats' : 'View Nearby Available Seats'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setOccupiedModalSeat(null);
                  setShowNearbyList(false);
                }}
                className="w-full py-2 px-4 rounded-lg text-xs font-medium text-slate-400 hover:text-white transition-colors whitespace-nowrap"
              >
                Return to Aircraft Cabin
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Collapsible Bottom Control Dock (Adapts cleanly between Exterior 360° and Interior Cabin) */}
      <div
        className={`absolute left-1/2 -translate-x-1/2 z-10 transition-transform duration-200 w-[min(960px,95%)] ${
          hudCollapsed ? 'bottom-0 translate-y-[calc(100%-34px)]' : 'bottom-4 translate-y-0'
        }`}
      >
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setHudCollapsed((c) => !c)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-t-lg bg-[#071124]/92 border border-b-0 border-slate-700 text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap"
          >
            {hudCollapsed ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            {hudCollapsed ? 'Show 3D Controls' : 'Hide Controls'}
          </button>
        </div>

        <div className="bg-[#071124]/95 border border-slate-700 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-white">
          {viewMode === 'exterior' ? (
            <>
              <div className="flex items-center gap-1.5 flex-wrap">
                <Compass className="w-4 h-4 text-[#C8A24D] mr-1 shrink-0" />
                {(
                  [
                    ['orbit360', '360° Hero'],
                    ['front', 'Nose'],
                    ['port', 'Port'],
                    ['starboard', 'Starboard'],
                    ['rear', 'Tail'],
                    ['top', 'Top Plan'],
                    ['wings', 'Wings'],
                    ['engines', 'Engines'],
                    ['gear', 'Landing Gear'],
                  ] as [ExteriorPreset, string][]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => applyExteriorPreset(key)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      exteriorPreset === key
                        ? 'bg-[#C8A24D] text-[#071124]'
                        : 'bg-[#0E1F3D] text-slate-300 hover:text-white hover:bg-slate-800'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setAutoRotateExterior((r) => !r)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border whitespace-nowrap ${
                    autoRotateExterior
                      ? 'bg-emerald-950 border-emerald-700 text-emerald-300'
                      : 'bg-[#0E1F3D] border-slate-700 text-slate-300'
                  }`}
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  {autoRotateExterior ? 'Auto-Orbit On' : 'Auto-Orbit Off'}
                </button>
                <button
                  type="button"
                  disabled={exportingGlb}
                  onClick={handleExportGlb}
                  title="Download 3D GLB aircraft model"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0E1F3D] border border-slate-700 hover:border-[#C8A24D] text-xs font-medium text-slate-200 whitespace-nowrap disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5 text-[#C8A24D]" />
                  {exportingGlb ? 'Exporting...' : 'Export .GLB'}
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('interior')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C8A24D] hover:bg-[#E2C77D] text-[#071124] text-xs font-semibold whitespace-nowrap"
                >
                  Enter Cabin
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-1.5 flex-wrap">
                <Compass className="w-4 h-4 text-[#C8A24D] mr-1 shrink-0" />
                {(
                  [
                    ['overview', 'Cabin Overview'],
                    ['aisle', 'Aisle Walk'],
                    ['top', 'Top Seat Map'],
                  ] as [CabinCameraPreset, string][]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => applyCabinPreset(key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      cabinPreset === key
                        ? 'bg-[#C8A24D] text-[#071124]'
                        : 'bg-[#0E1F3D] text-slate-300 hover:text-white hover:bg-slate-800'
                    }`}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setViewMode('exterior')}
                  className="px-3 py-1.5 rounded-lg bg-[#0E1F3D] border border-slate-700 text-xs font-medium text-slate-200 hover:text-white whitespace-nowrap"
                >
                  ← Exterior 360°
                </button>
              </div>

              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex items-center gap-1 bg-[#0E1F3D] rounded-lg p-0.5 border border-slate-800">
                  <button
                    type="button"
                    onClick={() => nudgeAisle(-3.5)}
                    title="Move Forward"
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-slate-300 hover:text-white whitespace-nowrap"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Fwd
                  </button>
                  <Navigation className="w-3 h-3 text-slate-500" />
                  <button
                    type="button"
                    onClick={() => nudgeAisle(3.5)}
                    title="Move Aft"
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-slate-300 hover:text-white whitespace-nowrap"
                  >
                    Aft
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {passengerCount > 1 && (
                  <div className="flex items-center gap-1">
                    {Array.from({ length: passengerCount }).map((_, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => onActivePassengerChange(idx)}
                        className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap ${
                          activePassengerIndex === idx
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-800 text-slate-300 hover:text-white'
                        }`}
                      >
                        Pax {idx + 1}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
