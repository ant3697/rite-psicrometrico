import React, { useState, useRef, useMemo, useCallback, useEffect } from 'react';
import {
  StatePoint,
  ProcessConnection,
  ChartBounds,
  ChartLayerVisibility,
  ChartType,
  UnitSystem,
  IsolatedProcessInfo,
  PsychroParamKey,
  OperatingCondition,
} from '../types/psychrometrics';
import {
  solveConstrainedStatePoint,
  getSaturationHumidityRatio,
  getWFromTdbRh,
  getEnthalpy,
  getWFromEnthalpy,
  getSpecificVolume,
  getWFromTdbTwb,
  getPvFromHumidityRatio,
  getDewPoint,
  getRelativeHumidity,
  getWetBulb,
  UnitConvert,
  ASHRAE55_SUMMER,
  ASHRAE55_WINTER,
  UNE_EN_16798_CAT1_SUMMER,
  UNE_EN_16798_CAT1_WINTER,
  UNE_EN_16798_CAT2_SUMMER,
  UNE_EN_16798_CAT2_WINTER,
  UNE_EN_16798_CAT3_SUMMER,
  UNE_EN_16798_CAT3_WINTER,
  PARAM_LABELS_ES,
} from '../utils/psychrolib';
import {
  computeEnthalpyDeviations,
  ASHRAE_SHR_VALUES,
  MOLLIER_SHR_VALUES,
  getSlopeFromSHR,
  getProtractorAngle,
  getCarrierSHRFromAngle,
  getMollierProtractorAngle,
  getMollierSHRFromAngle,
  calculateADP,
  getAshraeReferencePoint,
} from '../utils/ashraeScales';
import { FlyCarpetCarrierDiagram } from './FlyCarpetCarrierDiagram';
import { FlyCarpetMollierDiagram } from './FlyCarpetMollierDiagram';
import { FloatingPointWindow } from './FloatingPointWindow';
import { DiagramParamBadge } from './DiagramParamBadge';
import {
  getCarrierDewPointOnSaturation,
  getCarrierWetBulbPointOnSaturation,
  getMollierDewPointOnSaturation,
  getMollierWetBulbPointOnSaturation,
  getCarrierEnthalpyScalePoint,
  CARRIER_SAT_PTS,
  MOLLIER_SAT_PTS,
} from '../utils/carrierDiagramCoordinates';
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  Crosshair,
  RotateCcw,
  Move,
  Compass,
  FileText,
  Activity,
  Check,
  Target,
  Eye,
  EyeOff,
  Layers,
  Lock,
  Unlock,
  Pen,
  Pin,
  Edit2,
  X,
  Zap,
} from 'lucide-react';
import { ChartContextMenu, ContextMenuTarget } from './ChartContextMenu';
import { FloatingLayersWindow } from './FloatingLayersWindow';
import { WhiteboardAnnotationOverlay } from './WhiteboardAnnotationOverlay';
import { DaikinActionsModal } from './DaikinActionsModal';
import { DaikinActionResult } from '../utils/daikinActionsEngine';

export function getPointDesignation(name: string, fallbackIndex?: number): string {
  if (!name) return fallbackIndex !== undefined ? `P${fallbackIndex + 1}` : 'P1';
  const clean = name.trim();
  if (clean.includes(':')) {
    const part = clean.split(':')[0].trim();
    if (part.length <= 8) return part;
  }
  if (clean.includes('-')) {
    const part = clean.split('-')[0].trim();
    if (part.length <= 6) return part;
  }
  const puntoMatch = clean.match(/^Punto\s*(\d+)/i) || clean.match(/^P\s*(\d+)/i);
  if (puntoMatch) return `P${puntoMatch[1]}`;
  const pDirect = clean.match(/^(P\d+)/i);
  if (pDirect) return pDirect[1].toUpperCase();
  const first = clean.split(/\s+/)[0];
  if (first.length <= 4) return first;
  return fallbackIndex !== undefined ? `P${fallbackIndex + 1}` : clean.slice(0, 3).toUpperCase();
}

export type LabelDisplayMode = 'none' | 'basic' | 'all';

interface PsychrometricChartProps {
  points: StatePoint[];
  processes: ProcessConnection[];
  selectedPointId: string | null;
  onSelectPoint: (id: string | null) => void;
  onUpdatePointCoordinates: (id: string, tdb: number, w: number) => void;
  onAddPointAtCoordinates: (tdb: number, w: number) => void;
  pressure: number;
  chartType: ChartType;
  units: UnitSystem;
  layers: ChartLayerVisibility;
  labelDisplayMode?: LabelDisplayMode;
  onChangeLabelDisplayMode?: (mode: LabelDisplayMode) => void;
  isolatedProcessInfo?: IsolatedProcessInfo | null;
  isolatedPointIds?: string[];
  isolatedProcessIds?: string[];
  onSetIsolatedProcessInfo?: (info: IsolatedProcessInfo | null) => void;
  onDeletePoint?: (id: string) => void;
  onToggleHidePoint?: (id: string) => void;
  onDeleteProcess?: (id: string) => void;
  onDuplicatePoint?: (id: string) => void;
  onLocateModuleInAhu?: (moduleIdOrPointId: string) => void;
  onToggleLayer?: (layer: keyof ChartLayerVisibility) => void;
  isSplitView?: boolean;
  teachingMode?: boolean;
  teachingGuidePointId?: string | null;
  teachingGuideParam?: 'tdb' | 'rh' | 'h' | 'w' | 'twb' | 'tdp' | 'v' | null;
  teachingMixtureInfo?: {
    point1: StatePoint;
    point2: StatePoint;
    mixturePoint: StatePoint;
    ratio: number;
  } | null;
  isPanZoomLocked?: boolean;
  onTogglePanZoomLock?: () => void;
  onUpdatePoint?: (point: StatePoint) => void;
  onToggleFixParam?: (pointId: string, param: PsychroParamKey) => void;
  onClearFixedParams?: (pointId: string) => void;
  overlayConditions?: OperatingCondition[];
  projectorHighContrast?: boolean;
  showWhiteboardByDefault?: boolean;
  isMaximized?: boolean;
  onTogglePdiFullscreen?: () => void;
  onExitPdiFullscreen?: () => void;
  onApplyDaikinAction?: (result: DaikinActionResult) => void;
  onOpenDaikinModal?: () => void;
}

// Geometric helpers for anti-collision label layout
function segmentIntersectsRect(
  x1: number, y1: number, x2: number, y2: number,
  rx: number, ry: number, rw: number, rh: number
): boolean {
  if (x1 >= rx && x1 <= rx + rw && y1 >= ry && y1 <= ry + rh) return true;
  if (x2 >= rx && x2 <= rx + rw && y2 >= ry && y2 <= ry + rh) return true;

  function lineIntersects(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
    const denom = (by - ay) * (dx - cx) - (bx - ax) * (dy - cy);
    if (denom === 0) return false;
    const ua = ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / denom;
    const ub = ((dx - cx) * (cy - ay) - (dy - cy) * (cx - ax)) / denom;
    return ua >= 0 && ua <= 1 && ub >= 0 && ub <= 1;
  }

  return (
    lineIntersects(x1, y1, x2, y2, rx, ry, rx + rw, ry) ||
    lineIntersects(x1, y1, x2, y2, rx + rw, ry, rx + rw, ry + rh) ||
    lineIntersects(x1, y1, x2, y2, rx + rw, ry + rh, rx, ry + rh) ||
    lineIntersects(x1, y1, x2, y2, rx, ry + rh, rx, ry)
  );
}

function rectOverlapArea(
  r1x: number, r1y: number, r1w: number, r1h: number,
  r2x: number, r2y: number, r2w: number, r2h: number
): number {
  const overlapX = Math.max(0, Math.min(r1x + r1w, r2x + r2w) - Math.max(r1x, r2x));
  const overlapY = Math.max(0, Math.min(r1y + r1h, r2y + r2h) - Math.max(r1y, r2y));
  return overlapX * overlapY;
}

function pointNearRect(px: number, py: number, rx: number, ry: number, rw: number, rh: number, pad = 8): boolean {
  return px >= rx - pad && px <= rx + rw + pad && py >= ry - pad && py <= ry + rh + pad;
}

function distanceToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return Math.hypot(px - projX, py - projY);
}

interface PlacedPointLabel {
  pointId: string;
  boxX: number;
  boxY: number;
  width: number;
  height: number;
  lineStartX: number;
  lineStartY: number;
  lineEndX: number;
  lineEndY: number;
  hasLeader: boolean;
}

interface PlacedProcessLabel {
  processId: string;
  boxX: number;
  boxY: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
  hasLeader: boolean;
  leaderStartX: number;
  leaderStartY: number;
  leaderEndX: number;
  leaderEndY: number;
}

// Standard full psychrometric domain limits
const DEFAULT_BOUNDS: ChartBounds = {
  tdbMin: -10,
  tdbMax: 50,
  wMin: 0,
  wMax: 0.030, // 30 g/kg (matches exact scale of FlyCarpet SVG)
};

export const PsychrometricChart: React.FC<PsychrometricChartProps> = ({
  points,
  processes,
  selectedPointId,
  onSelectPoint,
  onUpdatePointCoordinates,
  onAddPointAtCoordinates,
  pressure,
  chartType,
  units,
  layers,
  isolatedProcessInfo,
  isolatedPointIds,
  isolatedProcessIds,
  onSetIsolatedProcessInfo,
  onDeletePoint,
  onToggleHidePoint,
  onDeleteProcess,
  onDuplicatePoint,
  onLocateModuleInAhu,
  onToggleLayer,
  labelDisplayMode: propLabelDisplayMode,
  onChangeLabelDisplayMode,
  isSplitView = false,
  teachingMode = false,
  teachingGuidePointId = null,
  teachingGuideParam = null,
  teachingMixtureInfo = null,
  isPanZoomLocked: propPanZoomLocked,
  onTogglePanZoomLock,
  onUpdatePoint,
  onToggleFixParam,
  onClearFixedParams,
  overlayConditions = [],
  projectorHighContrast = false,
  showWhiteboardByDefault = false,
  isMaximized: propIsMaximized,
  onTogglePdiFullscreen: propOnTogglePdiFullscreen,
  onExitPdiFullscreen: propOnExitPdiFullscreen,
  onApplyDaikinAction,
  onOpenDaikinModal,
}) => {
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Daikin Psychrometric Actions Modal state (14 actions)
  const [isDaikinModalOpen, setIsDaikinModalOpen] = useState<boolean>(false);
  const [daikinModalPointId, setDaikinModalPointId] = useState<string | null>(null);

  // Whiteboard Annotations PDI state
  const [showWhiteboard, setShowWhiteboard] = useState<boolean>(showWhiteboardByDefault);

  // Handlers for fixing/pinning psychrometric parameters on points
  const handleTogglePointFixParam = useCallback(
    (pointId: string, param: PsychroParamKey) => {
      if (onToggleFixParam) {
        onToggleFixParam(pointId, param);
        return;
      }
      const pt = points.find((p) => p.id === pointId);
      if (!pt) return;
      const currentFixed = pt.fixedParams || [];
      const isAlreadyFixed = currentFixed.includes(param);
      let nextFixed: PsychroParamKey[];
      const nextValues = { ...(pt.fixedValues || {}) };
      if (isAlreadyFixed) {
        nextFixed = currentFixed.filter((k) => k !== param);
        delete nextValues[param];
      } else {
        if (currentFixed.length >= 2) {
          delete nextValues[currentFixed[0]];
          nextFixed = [currentFixed[1], param];
        } else {
          nextFixed = [...currentFixed, param];
        }
        nextValues[param] = param === 'w' ? pt.w : (pt as any)[param];
      }
      const updated: StatePoint = {
        ...pt,
        fixedParams: nextFixed,
        fixedValues: nextValues,
        isLocked: nextFixed.length >= 2,
      };
      if (onUpdatePoint) {
        onUpdatePoint(updated);
      }
    },
    [points, onToggleFixParam, onUpdatePoint]
  );

  const handleClearPointFixedParams = useCallback(
    (pointId: string) => {
      if (onClearFixedParams) {
        onClearFixedParams(pointId);
        return;
      }
      const pt = points.find((p) => p.id === pointId);
      if (!pt) return;
      const updated: StatePoint = {
        ...pt,
        fixedParams: [],
        fixedValues: {},
        isLocked: false,
      };
      if (onUpdatePoint) {
        onUpdatePoint(updated);
      }
    },
    [points, onClearFixedParams, onUpdatePoint]
  );

  const handleCommitParamValue = useCallback(
    (pointId: string, param: PsychroParamKey, val: number) => {
      const pt = points.find((p) => p.id === pointId);
      if (!pt) return;
      const solved = solveConstrainedStatePoint(pt, param, val, pressure);
      if (onUpdatePoint) {
        onUpdatePoint(solved);
      } else {
        onUpdatePointCoordinates(pointId, solved.tdb, solved.w);
      }
    },
    [points, pressure, onUpdatePoint, onUpdatePointCoordinates]
  );

  // Direct Diagram Badge inline editing state & handlers
  const [chartEditingParam, setChartEditingParam] = useState<{ pointId: string; param: PsychroParamKey } | null>(null);
  const [chartEditVal, setChartEditVal] = useState<string>('');

  const handleStartChartEdit = useCallback(
    (pointId: string, param: PsychroParamKey, initialDisplayVal: number | string) => {
      setChartEditingParam({ pointId, param });
      setChartEditVal(typeof initialDisplayVal === 'number' ? initialDisplayVal.toString() : initialDisplayVal);
    },
    []
  );

  const handleStepChartEdit = useCallback((delta: number) => {
    setChartEditVal((prev) => {
      const cur = parseFloat(prev.replace(',', '.')) || 0;
      const next = +(cur + delta).toFixed(2);
      return next.toFixed(1);
    });
  }, []);

  const handleCommitChartEdit = useCallback(
    (pointId: string, param: PsychroParamKey, rawVal: string) => {
      const clean = rawVal.trim().replace(',', '.');
      let val = parseFloat(clean);
      if (!isNaN(val) && isFinite(val)) {
        if (param === 'w') {
          // In SI, user enters g/kg -> convert to kg/kg; in IP, grains/lb -> convert to kg/kg
          val = units === 'IP' ? UnitConvert.grainsLbToKgkg(val) : val / 1000;
        } else if (units === 'IP') {
          if (param === 'tdb' || param === 'twb' || param === 'tdp') {
            val = UnitConvert.fToC(val);
          } else if (param === 'h') {
            val = UnitConvert.btuLbToKJkg(val);
          } else if (param === 'v') {
            val = UnitConvert.ft3lbToM3kg(val);
          }
        }
        handleCommitParamValue(pointId, param, val);
      }
      setChartEditingParam(null);
    },
    [units, handleCommitParamValue]
  );

  const handleCancelChartEdit = useCallback(() => {
    setChartEditingParam(null);
  }, []);

  // Lock Zoom & Pan State (Especial para pantallas táctiles: fija la vista para mover puntos sin desplazar el diagrama)
  const [internalPanZoomLocked, setInternalPanZoomLocked] = useState(false);
  const isPanZoomLocked = propPanZoomLocked !== undefined ? propPanZoomLocked : internalPanZoomLocked;
  const togglePanZoomLocked = useCallback(() => {
    if (onTogglePanZoomLock) {
      onTogglePanZoomLock();
    } else {
      setInternalPanZoomLocked((prev) => !prev);
    }
  }, [onTogglePanZoomLock]);

  const isPanZoomLockedRef = useRef(isPanZoomLocked);
  useEffect(() => {
    isPanZoomLockedRef.current = isPanZoomLocked;
  }, [isPanZoomLocked]);

  // Label Display Mode: 3 estados:
  // 1. 'none': No se mostrarán etiquetas
  // 2. 'basic': Se mostrarán las etiquetas de Tbs y la humedad específica (por defecto)
  // 3. 'all': Se mostrarán todas las etiquetas
  const [localLabelDisplayMode, setLocalLabelDisplayMode] = useState<LabelDisplayMode>('basic');
  const labelMode = propLabelDisplayMode !== undefined ? propLabelDisplayMode : localLabelDisplayMode;

  const handleCycleLabelMode = useCallback(() => {
    const nextMode: LabelDisplayMode =
      labelMode === 'basic' ? 'all' : labelMode === 'all' ? 'none' : 'basic';
    if (onChangeLabelDisplayMode) {
      onChangeLabelDisplayMode(nextMode);
    } else {
      setLocalLabelDisplayMode(nextMode);
    }
  }, [labelMode, onChangeLabelDisplayMode]);

  // Floating Point Window inspector state for selected point (linked and enabled by default)
  const [showPointInspector, setShowPointInspector] = useState<boolean>(true);

  // Floating Layers Window state (accessible especially when maximized)
  const [showLayersWindow, setShowLayersWindow] = useState<boolean>(false);

  // Fullscreen / Maximized diagram mode occupying entire screen (Modo Pantalla Completa PDI)
  const [localIsMaximized, setLocalIsMaximized] = useState<boolean>(false);
  const isMaximized = propIsMaximized !== undefined ? propIsMaximized : localIsMaximized;
  const setIsMaximized = useCallback((val: boolean | ((prev: boolean) => boolean)) => {
    setLocalIsMaximized(val);
  }, []);

  // 3-in-1 Unified Exit Handler for "Salir PDI (Esc)"
  // Función 1: Salir de pantalla completa nativa del navegador (document.exitFullscreen)
  // Función 2: Contraer el diagrama a su tamaño estándar (setIsMaximized(false) / propOnExitPdiFullscreen)
  // Función 3: Cerrar las herramientas de pizarra interactiva (setShowWhiteboard(false))
  const handleExitPdi = useCallback(async () => {
    // 1. Salir de pantalla completa nativa
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen().catch(() => {});
      }
    } catch {
      // Ignorar fallo si ya no está en fullscreen
    }

    // 2. Contraer diagrama y restaurar tamaño normal
    setLocalIsMaximized(false);
    if (propOnExitPdiFullscreen) {
      propOnExitPdiFullscreen();
    }

    // 3. Cerrar herramientas de pizarra PDI
    setShowWhiteboard(false);
  }, [propOnExitPdiFullscreen]);

  // Unified Fullscreen PDI Handler for Psychrometric Chart
  const handleTogglePdiFullscreen = useCallback(async () => {
    if (propOnTogglePdiFullscreen) {
      propOnTogglePdiFullscreen();
      return;
    }
    try {
      if (!isMaximized) {
        setLocalIsMaximized(true);
        if (chartContainerRef.current && !document.fullscreenElement && chartContainerRef.current.requestFullscreen) {
          await chartContainerRef.current.requestFullscreen().catch(() => {});
        }
      } else {
        handleExitPdi();
      }
    } catch {
      // Fallback is purely local state
    }
  }, [isMaximized, propOnTogglePdiFullscreen, handleExitPdi]);

  // Sync isMaximized state with native browser fullscreen changes
  useEffect(() => {
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement && isMaximized) {
        setLocalIsMaximized(false);
        if (propOnExitPdiFullscreen) {
          propOnExitPdiFullscreen();
        }
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, [isMaximized, propOnExitPdiFullscreen]);

  // Manual Zoom input state & double-click 100% reset
  const [isEditingZoom, setIsEditingZoom] = useState<boolean>(false);
  const [zoomInputValue, setZoomInputValue] = useState<string>('');
  const zoomClickTimerRef = useRef<number | null>(null);

  const handleZoomBadgeClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (zoomClickTimerRef.current !== null) {
      // Second rapid click -> Double click detected! Reset to 100% zoom
      window.clearTimeout(zoomClickTimerRef.current);
      zoomClickTimerRef.current = null;
      handleSetZoom100();
    } else {
      // First click: wait 240ms. If no second click arrives, enter manual edit mode
      zoomClickTimerRef.current = window.setTimeout(() => {
        zoomClickTimerRef.current = null;
        setIsEditingZoom(true);
        setZoomInputValue(String(Math.round((viewBoxWidth / viewBox.width) * 100)));
      }, 240);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // 1. Escape key handling (Salir PDI con 3 funciones simultáneas o deseleccionar punto)
      if (e.key === 'Escape') {
        if (isMaximized || showWhiteboard) {
          handleExitPdi();
          return;
        }
        if (selectedPointId) {
          onSelectPoint(null);
          return;
        }
      }

      // 2. Ignore keypresses if user is currently interacting with an input/textarea/select
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
         activeEl.tagName === 'TEXTAREA' ||
         activeEl.tagName === 'SELECT' ||
         activeEl.isContentEditable)
      ) {
        return;
      }

      // 3. Arrow Keys: Desplazar punto seleccionado con alta precisión
      if (
        selectedPointId &&
        (e.key === 'ArrowUp' ||
         e.key === 'ArrowDown' ||
         e.key === 'ArrowLeft' ||
         e.key === 'ArrowRight')
      ) {
        const selectedPt = points.find((p) => p.id === selectedPointId);
        if (!selectedPt) return;

        // Prevent page scrolling with arrow keys while fine-tuning point
        e.preventDefault();

        // Incrementos según modificador:
        // Normal: 0.1 °C / 0.1 g/kg (0.0001 kg/kg)
        // Shift: 0.5 °C / 0.5 g/kg (0.0005 kg/kg)
        // Alt / Ctrl / Meta: 0.01 °C / 0.01 g/kg (0.00001 kg/kg - ultra precisión)
        const isCoarse = e.shiftKey;
        const isFine = e.altKey || e.ctrlKey || e.metaKey;

        const stepTdb = isFine ? 0.01 : isCoarse ? 0.5 : 0.1;
        const stepW = isFine ? 0.00001 : isCoarse ? 0.0005 : 0.0001; // en kg/kg

        let deltaTdb = 0;
        let deltaW = 0;

        if (chartType === 'carrier') {
          // Carrier: eje horizontal es Tbs, eje vertical es w
          if (e.key === 'ArrowRight') deltaTdb = stepTdb;
          else if (e.key === 'ArrowLeft') deltaTdb = -stepTdb;
          else if (e.key === 'ArrowUp') deltaW = stepW;
          else if (e.key === 'ArrowDown') deltaW = -stepW;
        } else {
          // Mollier: eje horizontal es w, eje vertical es Tbs
          if (e.key === 'ArrowRight') deltaW = stepW;
          else if (e.key === 'ArrowLeft') deltaW = -stepW;
          else if (e.key === 'ArrowUp') deltaTdb = stepTdb;
          else if (e.key === 'ArrowDown') deltaTdb = -stepTdb;
        }

        const newTdb = Number((selectedPt.tdb + deltaTdb).toFixed(2));
        const newW = Number(Math.max(0, selectedPt.w + deltaW).toFixed(5));

        const clampedTdb = Math.max(DEFAULT_BOUNDS.tdbMin, Math.min(DEFAULT_BOUNDS.tdbMax, newTdb));
        const clampedW = Math.max(0, Math.min(DEFAULT_BOUNDS.wMax, newW));

        onUpdatePointCoordinates(selectedPt.id, clampedTdb, clampedW);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isMaximized,
    showWhiteboard,
    handleExitPdi,
    selectedPointId,
    points,
    chartType,
    onSelectPoint,
    onUpdatePointCoordinates,
  ]);

  // Precomputed polyline strings for the 100% Saturation / Línea de Rocío
  const carrierSatPolylineStr = useMemo(
    () => CARRIER_SAT_PTS.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '),
    []
  );
  const mollierSatPolylineStr = useMemo(
    () => MOLLIER_SAT_PTS.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '),
    []
  );

  // SVG Canvas dimensions tightly tailored to fill window
  const viewBoxWidth = 902;
  const viewBoxHeight = 652;

  // Toggle to dim rather than completely hide non-isolated cycle points/processes
  const [dimOtherProcesses, setDimOtherProcesses] = useState<boolean>(false);

  // Context Menu State (for right-click on points, processes, or canvas)
  const [contextMenu, setContextMenu] = useState<ContextMenuTarget | null>(null);

  // Check if an active isolation is present
  const hasActiveIsolation = Boolean(
    (isolatedPointIds && isolatedPointIds.length > 0) ||
    (isolatedProcessIds && isolatedProcessIds.length > 0) ||
    isolatedProcessInfo
  );

  // Check if a point belongs to the isolated module process
  const isPointIsolated = useCallback(
    (ptId: string) => {
      if (isolatedPointIds && isolatedPointIds.length > 0) {
        return isolatedPointIds.includes(ptId);
      }
      if (!isolatedProcessInfo) return true;
      if (isolatedProcessInfo.isPassive) {
        return ptId === isolatedProcessInfo.entryPoint.id;
      }
      return (
        ptId === isolatedProcessInfo.entryPoint.id ||
        ptId === isolatedProcessInfo.exitPoint.id ||
        (isolatedProcessInfo.secondaryEntryPoint && ptId === isolatedProcessInfo.secondaryEntryPoint.id)
      );
    },
    [isolatedPointIds, isolatedProcessInfo]
  );

  // Check if a process connection belongs to the isolated module process
  const isProcessIsolated = useCallback(
    (proc: ProcessConnection) => {
      if (isolatedProcessIds && isolatedProcessIds.length > 0) {
        return isolatedProcessIds.includes(proc.id);
      }
      if (!isolatedProcessInfo) return true;
      if (isolatedProcessInfo.isPassive) return false;
      if (isolatedProcessInfo.processId && proc.id === isolatedProcessInfo.processId) {
        return true;
      }
      if (isolatedProcessInfo.process) {
        return proc.id === isolatedProcessInfo.process.id;
      }
      return (
        proc.fromPointId === isolatedProcessInfo.entryPoint.id &&
        proc.toPointId === isolatedProcessInfo.exitPoint.id
      );
    },
    [isolatedProcessIds, isolatedProcessInfo]
  );

  // Official Chart Theme: 'ashrae_classic' (Canonical Green on technical paper), 'valcon_color' (Polychrome), or 'dark_blueprint' (CAD)
  const [chartTheme, setChartTheme] = useState<'ashrae_classic' | 'valcon_color' | 'dark_blueprint'>('ashrae_classic');
  const [localShowProtractor, setLocalShowProtractor] = useState<boolean>(false);
  const showProtractor = layers.shrProtractor !== undefined ? layers.shrProtractor : localShowProtractor;

  const handleToggleProtractor = useCallback(() => {
    if (onToggleLayer) {
      onToggleLayer('shrProtractor');
    }
    setLocalShowProtractor((prev) => !prev);
  }, [onToggleLayer]);

  const [showEnthalpyDeviations, setShowEnthalpyDeviations] = useState<boolean>(true);
  const [selectedSHR, setSelectedSHR] = useState<number | null>(null);
  const [hoveredProtractorSHR, setHoveredProtractorSHR] = useState<number | null>(null);
  const activeSHR = hoveredProtractorSHR ?? selectedSHR;

  // Diagram domain bounds: fixed standard canonical psychrometric domain
  const bounds = DEFAULT_BOUNDS;

  // Unified Diagram Viewport (Zoom and Pan apply synchronously to the container frame, axes, and all contents)
  const DEFAULT_VIEWBOX = useMemo(() => ({ x: 0, y: 0, width: viewBoxWidth, height: viewBoxHeight }), [viewBoxWidth, viewBoxHeight]);
  const [viewBox, setViewBox] = useState<{ x: number; y: number; width: number; height: number }>({
    x: 0,
    y: 0,
    width: viewBoxWidth,
    height: viewBoxHeight,
  });

  useEffect(() => {
    setViewBox({ x: 0, y: 0, width: viewBoxWidth, height: viewBoxHeight });
  }, [chartType, viewBoxWidth, viewBoxHeight]);

  // Optimized margins giving clean clearance for official ASHRAE outer enthalpy scale and FCS scale
  const margin = useMemo(() => {
    if (chartType === 'mollier') {
      return {
        top: 51,
        right: 72,
        bottom: 62,
        left: 70,
      };
    }
    return {
      top: 50,
      right: 73,
      bottom: 62,
      left: 70,
    };
  }, [chartType]);

  const plotWidth = viewBoxWidth - margin.left - margin.right;
  const plotHeight = viewBoxHeight - margin.top - margin.bottom;

  const innerPlotTransform = undefined;

  // Pan & Drag state
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ clientX: number; clientY: number; viewBox: typeof DEFAULT_VIEWBOX }>({
    clientX: 0,
    clientY: 0,
    viewBox: { x: 0, y: 0, width: viewBoxWidth, height: viewBoxHeight },
  });
  const hasMovedRef = useRef<boolean>(false);
  const [draggedPointId, setDraggedPointId] = useState<string | null>(null);

  // Cursor hover thermodynamic state
  const [hoverCoords, setHoverCoords] = useState<{
    x: number;
    y: number;
    tdb: number;
    w: number;
    rh: number;
    h: number;
    twb: number;
    tdp: number;
    v: number;
  } | null>(null);

  const [lastHoverCoords, setLastHoverCoords] = useState<{
    x: number;
    y: number;
    tdb: number;
    w: number;
    rh: number;
    h: number;
    twb: number;
    tdp: number;
    v: number;
  } | null>(null);

  useEffect(() => {
    if (hoverCoords) {
      setLastHoverCoords(hoverCoords);
    }
  }, [hoverCoords]);

  // Coordinate mapping: Tdb, W -> SVG X, Y (Carrier Chart)
  // Accounts for the official Carrier slanted dry-bulb isotherms matching FlyCarpetCarrierDiagram
  const coordToPixelCarrier = useCallback(
    (tdb: number, w: number): [number, number] => {
      const py =
        margin.top +
        plotHeight -
        ((w - bounds.wMin) / (bounds.wMax - bounds.wMin)) * plotHeight;
      const xBase =
        margin.left +
        ((tdb - bounds.tdbMin) / (bounds.tdbMax - bounds.tdbMin)) * plotWidth;
      const px = xBase - (bounds.tdbMax - tdb) * 22.77777777777778 * w;
      return [px, py];
    },
    [bounds, margin.left, margin.top, plotWidth, plotHeight]
  );

  // Inverse Coordinate mapping: SVG X, Y -> Tdb, W (Carrier Chart)
  const pixelToCoordCarrier = useCallback(
    (px: number, py: number): [number, number] => {
      const w = Math.max(
        0,
        bounds.wMin +
          ((margin.top + plotHeight - py) / plotHeight) * (bounds.wMax - bounds.wMin)
      );
      const k = 22.77777777777778 * w;
      const tdb = (px - 196.5 + bounds.tdbMax * k) / (12.65 + k);
      return [tdb, w];
    },
    [bounds, margin.left, margin.top, plotWidth, plotHeight]
  );

  // Coordinate mapping: Mollier h-x Diagram (Horizontal: W 0-30 g/kg, Vertical: Tdb -10 to 50 °C)
  const coordToPixelMollier = useCallback(
    (tdb: number, w: number): [number, number] => {
      const px =
        margin.left +
        ((w - bounds.wMin) / (bounds.wMax - bounds.wMin)) * plotWidth;
      const py =
        margin.top +
        plotHeight -
        ((tdb - bounds.tdbMin) / (bounds.tdbMax - bounds.tdbMin)) * plotHeight;
      return [px, py];
    },
    [bounds, margin.left, margin.top, plotWidth, plotHeight]
  );

  const pixelToCoordMollier = useCallback(
    (px: number, py: number): [number, number] => {
      const w =
        bounds.wMin +
        ((px - margin.left) / plotWidth) * (bounds.wMax - bounds.wMin);
      const tdb =
        bounds.tdbMin +
        ((margin.top + plotHeight - py) / plotHeight) * (bounds.tdbMax - bounds.tdbMin);
      return [tdb, w];
    },
    [bounds, margin.left, margin.top, plotWidth, plotHeight]
  );

  const coordToPixel = useCallback(
    (tdb: number, w: number): [number, number] => {
      if (chartType === 'mollier') {
        return coordToPixelMollier(tdb, w);
      }
      return coordToPixelCarrier(tdb, w);
    },
    [chartType, coordToPixelCarrier, coordToPixelMollier]
  );

  const pixelToCoord = useCallback(
    (px: number, py: number): [number, number] => {
      if (chartType === 'mollier') {
        return pixelToCoordMollier(px, py);
      }
      return pixelToCoordCarrier(px, py);
    },
    [chartType, pixelToCoordCarrier, pixelToCoordMollier]
  );

  // ---------------- UNIFIED ZOOM, PAN & FIT OPERATIONS (CONTAINER + CONTENTS) ----------------
  const handleZoomIn = () => {
    if (isPanZoomLocked) return;
    setViewBox((prev) => {
      const newWidth = Math.max(120, prev.width * 0.8);
      const newHeight = (newWidth / viewBoxWidth) * viewBoxHeight;
      const zoomPercent = (viewBoxWidth / newWidth) * 100;
      if (Math.abs(zoomPercent - 100) < 3) {
        return {
          x: 0,
          y: 0,
          width: viewBoxWidth,
          height: viewBoxHeight,
        };
      }
      return {
        x: prev.x + (prev.width - newWidth) / 2,
        y: prev.y + (prev.height - newHeight) / 2,
        width: newWidth,
        height: newHeight,
      };
    });
  };

  const handleZoomOut = () => {
    if (isPanZoomLocked) return;
    setViewBox((prev) => {
      const newWidth = Math.min(3600, prev.width * 1.25);
      const newHeight = (newWidth / viewBoxWidth) * viewBoxHeight;
      const zoomPercent = (viewBoxWidth / newWidth) * 100;
      if (Math.abs(zoomPercent - 100) < 3) {
        return {
          x: 0,
          y: 0,
          width: viewBoxWidth,
          height: viewBoxHeight,
        };
      }
      return {
        x: prev.x + (prev.width - newWidth) / 2,
        y: prev.y + (prev.height - newHeight) / 2,
        width: newWidth,
        height: newHeight,
      };
    });
  };

  const handleSetZoom100 = useCallback(() => {
    setViewBox({
      x: 0,
      y: 0,
      width: viewBoxWidth,
      height: viewBoxHeight,
    });
  }, [viewBoxWidth, viewBoxHeight]);

  const handleSetZoom = useCallback((targetPercent: number) => {
    const clamped = Math.max(20, Math.min(600, targetPercent));
    if (Math.abs(clamped - 100) < 0.1) {
      handleSetZoom100();
      return;
    }
    const factor = clamped / 100;
    const newWidth = viewBoxWidth / factor;
    const newHeight = (newWidth / viewBoxWidth) * viewBoxHeight;
    setViewBox((prev) => {
      const centerX = prev.x + prev.width / 2;
      const centerY = prev.y + prev.height / 2;
      return {
        x: centerX - newWidth / 2,
        y: centerY - newHeight / 2,
        width: newWidth,
        height: newHeight,
      };
    });
  }, [viewBoxWidth, viewBoxHeight, handleSetZoom100]);

  // Centrar el diagrama psicrométrico en la pantalla
  const handleCenterDiagram = useCallback(() => {
    setViewBox((prev) => {
      // Si el ancho está en el 100% (o prácticamente 100%), centrar en origen exacto
      if (Math.abs(prev.width - viewBoxWidth) < 2) {
        return {
          x: 0,
          y: 0,
          width: viewBoxWidth,
          height: viewBoxHeight,
        };
      }
      return {
        ...prev,
        x: (viewBoxWidth - prev.width) / 2,
        y: (viewBoxHeight - prev.height) / 2,
      };
    });
  }, [viewBoxWidth, viewBoxHeight]);

  const handleCenterCycle = handleCenterDiagram;

  const handleResetBounds = () => {
    handleSetZoom100();
  };

  // Center diagram on a single state point with focused zoom
  const handleCenterPoint = useCallback((tdb: number, w: number) => {
    const [px, py] = coordToPixel(tdb, w);
    setViewBox((prev) => {
      const zoomWidth = Math.min(prev.width, 420);
      const zoomHeight = (zoomWidth / viewBoxWidth) * viewBoxHeight;
      return {
        x: px - zoomWidth / 2,
        y: py - zoomHeight / 2,
        width: zoomWidth,
        height: zoomHeight,
      };
    });
  }, [coordToPixel, viewBoxWidth, viewBoxHeight]);

  // Center diagram on a process connection between two points
  const handleCenterProcess = useCallback((p1: StatePoint, p2: StatePoint) => {
    const [x1, y1] = coordToPixel(p1.tdb, p1.w);
    const [x2, y2] = coordToPixel(p2.tdb, p2.w);
    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const zoomWidth = Math.max(380, Math.min(750, dist * 2.8));
    const zoomHeight = (zoomWidth / viewBoxWidth) * viewBoxHeight;

    setViewBox({
      x: midX - zoomWidth / 2,
      y: midY - zoomHeight / 2,
      width: zoomWidth,
      height: zoomHeight,
    });
  }, [coordToPixel, viewBoxWidth, viewBoxHeight]);

  // Mathematically exact SVG cursor coordinate resolution via SVG CTM (accounts for viewBox, preserveAspectRatio letterboxing, touches, and DPI)
  const getSvgCursorPoint = useCallback(
    (e: React.MouseEvent | MouseEvent | React.WheelEvent | { clientX: number; clientY: number }): { x: number; y: number } => {
      if (!svgRef.current) return { x: 0, y: 0 };
      const svg = svgRef.current;
      const ctm = svg.getScreenCTM();
      if (ctm) {
        const pt = svg.createSVGPoint();
        pt.x = e.clientX;
        pt.y = e.clientY;
        const transformed = pt.matrixTransform(ctm.inverse());
        return { x: transformed.x, y: transformed.y };
      }
      // Geometric fallback
      const rect = svg.getBoundingClientRect();
      const scale = Math.min(rect.width / viewBox.width, rect.height / viewBox.height);
      const offsetX = (rect.width - viewBox.width * scale) / 2;
      const offsetY = (rect.height - viewBox.height * scale) / 2;
      return {
        x: viewBox.x + (e.clientX - rect.left - offsetX) / scale,
        y: viewBox.y + (e.clientY - rect.top - offsetY) / scale,
      };
    },
    [viewBox]
  );

  // Non-passive wheel zoom listener attached directly to SVG canvas
  // Accurately zooms both container and contents around cursor
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const onWheelNative = (e: WheelEvent) => {
      if (isPanZoomLockedRef.current) return;
      e.preventDefault();
      e.stopPropagation();

      const rect = svg.getBoundingClientRect();
      const factor = e.deltaY < 0 ? 0.85 : 1.18;

      const clientX = e.clientX;
      const clientY = e.clientY;

      setViewBox((prev) => {
        const newWidth = Math.max(120, Math.min(3600, prev.width * factor));
        const newHeight = (newWidth / viewBoxWidth) * viewBoxHeight;

        // Si el zoom resultante queda muy cerca del 100% (entre 97% y 103%), encajar al 100% y centrar exactamente
        const zoomPercent = (viewBoxWidth / newWidth) * 100;
        if (Math.abs(zoomPercent - 100) < 3) {
          return {
            x: 0,
            y: 0,
            width: viewBoxWidth,
            height: viewBoxHeight,
          };
        }

        const mouseRatioX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        const mouseRatioY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));

        const svgMouseX = prev.x + mouseRatioX * prev.width;
        const svgMouseY = prev.y + mouseRatioY * prev.height;

        return {
          x: svgMouseX - mouseRatioX * newWidth,
          y: svgMouseY - mouseRatioY * newHeight,
          width: newWidth,
          height: newHeight,
        };
      });
    };

    svg.addEventListener('wheel', onWheelNative, { passive: false });
    return () => {
      svg.removeEventListener('wheel', onWheelNative);
    };
  }, [viewBoxWidth, viewBoxHeight]);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (draggedPointId || isPanZoomLocked) return;
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    setIsPanning(true);
    hasMovedRef.current = false;
    panStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      viewBox: { ...viewBox },
    };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!svgRef.current) return;
    const { x: rawPx, y: rawPy } = getSvgCursorPoint(e);

    if (draggedPointId) {
      const pt = points.find((p) => p.id === draggedPointId);
      if (pt) {
        if (pt.isLocked || (pt.fixedParams && pt.fixedParams.length >= 2)) {
          return;
        }
        let [targetTdb, targetW] = pixelToCoord(rawPx, rawPy);
        const ws = getSaturationHumidityRatio(targetTdb, pressure);

        if (pt.fixedParams?.includes('w')) {
          targetW = pt.fixedValues?.w ?? pt.w;
        } else if (pt.fixedParams?.includes('tdb')) {
          targetTdb = pt.fixedValues?.tdb ?? pt.tdb;
        } else if (pt.fixedParams?.includes('rh')) {
          const fixedRh = pt.fixedValues?.rh ?? pt.rh;
          targetW = getWFromTdbRh(targetTdb, fixedRh, pressure);
        } else if (pt.fixedParams?.includes('h')) {
          const fixedH = pt.fixedValues?.h ?? pt.h;
          targetW = getWFromEnthalpy(targetTdb, fixedH);
        } else if (pt.fixedParams?.includes('twb')) {
          const fixedTwb = pt.fixedValues?.twb ?? pt.twb;
          targetW = getWFromTdbTwb(targetTdb, Math.min(targetTdb, fixedTwb), pressure);
        }

        targetW = Math.max(0.0001, Math.min(ws, targetW));
        onUpdatePointCoordinates(draggedPointId, targetTdb, targetW);
      }
      return;
    }

    if (isPanning) {
      const rect = svgRef.current.getBoundingClientRect();
      const scaleX = viewBox.width / rect.width;
      const scaleY = viewBox.height / rect.height;

      const dx = (e.clientX - panStartRef.current.clientX) * scaleX;
      const dy = (e.clientY - panStartRef.current.clientY) * scaleY;

      if (Math.hypot(dx, dy) > 2) {
        hasMovedRef.current = true;
      }

      setViewBox({
        ...panStartRef.current.viewBox,
        x: panStartRef.current.viewBox.x - dx,
        y: panStartRef.current.viewBox.y - dy,
      });
      return;
    }

    // Protractor hover detection (Carrier / Mollier)
    if (showProtractor && !isPanning && !draggedPointId) {
      if (chartType === 'carrier') {
        const d = Math.hypot(rawPx - 194.6, rawPy - 75.6);
        if (d >= 8 && d <= 130 && rawPy >= 65) {
          const dx = rawPx - 194.6;
          const dy = rawPy - 75.6;
          if (dx <= 2 && dy >= -2) {
            const alpha = Math.atan2(Math.max(0, dy), Math.max(0.0001, -dx));
            const calculatedSHR = getCarrierSHRFromAngle(alpha, plotWidth, plotHeight, 60, 0.030);
            const matchedTick = ASHRAE_SHR_VALUES.find((t) => Math.abs(t.shr - calculatedSHR) < 0.018);
            const finalSHR = matchedTick ? matchedTick.shr : Number(calculatedSHR.toFixed(2));
            setHoveredProtractorSHR(finalSHR);
          } else {
            setHoveredProtractorSHR(null);
          }
        } else {
          setHoveredProtractorSHR(null);
        }
      } else {
        const d = Math.hypot(rawPx - 794.0, rawPy - 480.7);
        if (d >= 8 && d <= 95) {
          const dx = 794.0 - rawPx;
          const dy = rawPy - 480.7;
          if (dx >= -2 && dy >= -2) {
            const gamma = Math.atan2(Math.max(0, dy), Math.max(0.0001, dx));
            const calculatedSHR = getMollierSHRFromAngle(gamma, plotWidth, plotHeight, 60, 0.030);
            const matchedTick = MOLLIER_SHR_VALUES.find((t) => Math.abs(t.shr - calculatedSHR) < 0.018);
            const finalSHR = matchedTick ? matchedTick.shr : Number(calculatedSHR.toFixed(2));
            setHoveredProtractorSHR(finalSHR);
          } else {
            setHoveredProtractorSHR(null);
          }
        } else {
          setHoveredProtractorSHR(null);
        }
      }
    } else {
      setHoveredProtractorSHR(null);
    }

    // Inspect thermodynamics under cursor if inside plot
    if (
      rawPx >= margin.left &&
      rawPx <= margin.left + plotWidth &&
      rawPy >= margin.top &&
      rawPy <= margin.top + plotHeight
    ) {
      const [tdb, w] = pixelToCoord(rawPx, rawPy);
      const rawW = Math.max(0, w);
      const wSat = getSaturationHumidityRatio(tdb, pressure);
      const safeW = Math.min(wSat, rawW);
      const isSuperSaturated = rawW > wSat * 1.002;

      const rh = isSuperSaturated ? 100 : getRelativeHumidity(tdb, safeW, pressure);
      const h = getEnthalpy(tdb, safeW);
      const twb = getWetBulb(tdb, safeW, pressure);
      const pv = getPvFromHumidityRatio(safeW, pressure);
      const tdp = getDewPoint(pv);
      const v = getSpecificVolume(tdb, safeW, pressure);

      setHoverCoords({
        x: rawPx,
        y: rawPy,
        tdb: Number(tdb.toFixed(2)),
        w: Number(rawW.toFixed(5)),
        rh,
        h,
        twb,
        tdp,
        v,
      });
    } else {
      setHoverCoords(null);
    }
  };

  const handleMouseUp = () => {
    setIsPanning(false);
    setDraggedPointId(null);
  };

  // Touch gesture support: 1-finger pan/point-drag and 2-finger pinch-to-zoom
  const chartTouchStartRef = useRef<{
    touches: { x: number; y: number }[];
    distance: number;
    viewBox: typeof DEFAULT_VIEWBOX;
  }>({
    touches: [],
    distance: 0,
    viewBox: { x: 0, y: 0, width: viewBoxWidth, height: viewBoxHeight },
  });

  const handleTouchStart = (e: React.TouchEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    // Si el toque se inicia sobre un punto o su zona de arrastre, dejar que el punto lo gestione
    if (Boolean((e.target as Element).closest('[data-point-id]'))) return;

    if (isPanZoomLocked) {
      setIsPanning(false);
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      setIsPanning(true);
      hasMovedRef.current = false;
      chartTouchStartRef.current = {
        touches: [{ x: t.clientX, y: t.clientY }],
        distance: 0,
        viewBox: { ...viewBox },
      };
    } else if (e.touches.length === 2) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      chartTouchStartRef.current = {
        touches: [
          { x: t0.clientX, y: t0.clientY },
          { x: t1.clientX, y: t1.clientY },
        ],
        distance: dist > 0 ? dist : 1,
        viewBox: { ...viewBox },
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!svgRef.current) return;

    // 1. Arrastre de puntos en pantalla táctil (siempre activo, incluso si zoom/pan están bloqueados)
    if (draggedPointId && e.touches.length >= 1) {
      if (e.cancelable) e.preventDefault();
      const t = e.touches[0];
      const { x: rawPx, y: rawPy } = getSvgCursorPoint(t);
      const pt = points.find((p) => p.id === draggedPointId);
      if (pt) {
        if (pt.isLocked || (pt.fixedParams && pt.fixedParams.length >= 2)) {
          return;
        }
        let [targetTdb, targetW] = pixelToCoord(rawPx, rawPy);
        const ws = getSaturationHumidityRatio(targetTdb, pressure);

        if (pt.fixedParams?.includes('w')) {
          targetW = pt.fixedValues?.w ?? pt.w;
        } else if (pt.fixedParams?.includes('tdb')) {
          targetTdb = pt.fixedValues?.tdb ?? pt.tdb;
        } else if (pt.fixedParams?.includes('rh')) {
          const fixedRh = pt.fixedValues?.rh ?? pt.rh;
          targetW = getWFromTdbRh(targetTdb, fixedRh, pressure);
        } else if (pt.fixedParams?.includes('h')) {
          const fixedH = pt.fixedValues?.h ?? pt.h;
          targetW = getWFromEnthalpy(targetTdb, fixedH);
        } else if (pt.fixedParams?.includes('twb')) {
          const fixedTwb = pt.fixedValues?.twb ?? pt.twb;
          targetW = getWFromTdbTwb(targetTdb, Math.min(targetTdb, fixedTwb), pressure);
        }

        targetW = Math.max(0.0001, Math.min(ws, targetW));
        onUpdatePointCoordinates(draggedPointId, targetTdb, targetW);
      }
      return;
    }

    // 2. Si el zoom y paneo están bloqueados, no desplazar ni cambiar tamaño del diagrama
    if (isPanZoomLocked) return;

    if (e.touches.length === 1 && isPanning) {
      const t = e.touches[0];
      const rect = svgRef.current.getBoundingClientRect();
      const scaleX = viewBox.width / rect.width;
      const scaleY = viewBox.height / rect.height;

      const dx = (t.clientX - chartTouchStartRef.current.touches[0].x) * scaleX;
      const dy = (t.clientY - chartTouchStartRef.current.touches[0].y) * scaleY;

      if (Math.hypot(dx, dy) > 2) {
        hasMovedRef.current = true;
      }

      setViewBox({
        ...chartTouchStartRef.current.viewBox,
        x: chartTouchStartRef.current.viewBox.x - dx,
        y: chartTouchStartRef.current.viewBox.y - dy,
      });
    } else if (e.touches.length === 2 && chartTouchStartRef.current.distance > 0) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const currentDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const factor = chartTouchStartRef.current.distance / Math.max(10, currentDist);

      const initVb = chartTouchStartRef.current.viewBox;
      const newWidth = Math.max(120, Math.min(3600, initVb.width * factor));
      const newHeight = (newWidth / viewBoxWidth) * viewBoxHeight;

      const midClientX = (t0.clientX + t1.clientX) / 2;
      const midClientY = (t0.clientY + t1.clientY) / 2;
      const rect = svgRef.current.getBoundingClientRect();
      const ratioX = (midClientX - rect.left) / rect.width;
      const ratioY = (midClientY - rect.top) / rect.height;

      const svgMidX = initVb.x + ratioX * initVb.width;
      const svgMidY = initVb.y + ratioY * initVb.height;

      setViewBox({
        x: svgMidX - ratioX * newWidth,
        y: svgMidY - ratioY * newHeight,
        width: newWidth,
        height: newHeight,
      });
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length === 0) {
      setIsPanning(false);
      setDraggedPointId(null);
    } else if (e.touches.length === 1) {
      const t = e.touches[0];
      chartTouchStartRef.current = {
        touches: [{ x: t.clientX, y: t.clientY }],
        distance: 0,
        viewBox: { ...viewBox },
      };
    }
  };

  const handleSvgClick = (e: React.MouseEvent) => {
    if (chartEditingParam) {
      setChartEditingParam(null);
    }
    if (draggedPointId || (isPanning && hasMovedRef.current)) return;
    if (hoveredProtractorSHR !== null) {
      setSelectedSHR((prev) => (prev === hoveredProtractorSHR ? null : hoveredProtractorSHR));
      return;
    }
    if (e.detail === 2) {
      if (hoverCoords) {
        onAddPointAtCoordinates(hoverCoords.tdb, hoverCoords.w);
      }
    } else {
      // If clicking directly on empty diagram background, deselect point
      const target = e.target as HTMLElement;
      if (
        target.tagName === 'svg' ||
        target.classList.contains('plot-bg-rect') ||
        target.getAttribute('fill') === themeStyles.plotBg
      ) {
        onSelectPoint(null);
      }
    }
  };

  // ---------------- DYNAMIC AXES TICKS GENERATION -----------------
  const xTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let t = -10; t <= 50; t += 5) {
      ticks.push(t);
    }
    return ticks;
  }, []);

  const yTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let w = 0; w <= 30; w += 2) {
      ticks.push(w);
    }
    return ticks;
  }, []);

  // Generate curves data (cached and strictly bounded)
  const chartCurves = useMemo(() => {
    // 1. Saturation curve (RH = 100%) - strictly bounded to bounds.wMax
    const satPoints: Array<[number, number]> = [];
    const tStep = 0.5;
    for (let t = bounds.tdbMin; t <= bounds.tdbMax; t += tStep) {
      const ws = getSaturationHumidityRatio(t, pressure);
      if (ws <= bounds.wMax) {
        satPoints.push(coordToPixel(t, ws));
      } else {
        let low = t - tStep;
        let high = t;
        for (let iter = 0; iter < 10; iter++) {
          const mid = (low + high) / 2;
          if (getSaturationHumidityRatio(mid, pressure) < bounds.wMax) {
            low = mid;
          } else {
            high = mid;
          }
        }
        satPoints.push(coordToPixel((low + high) / 2, bounds.wMax));
        break;
      }
    }
    const satPath =
      satPoints.length > 0
        ? `M ${satPoints.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' L ')}`
        : '';

    // 2. Relative Humidity curves (10% to 90%)
    const rhCurves: Array<{ rh: number; path: string }> = [];
    for (let rh = 10; rh <= 90; rh += 10) {
      const pts: Array<[number, number]> = [];
      for (let t = bounds.tdbMin; t <= bounds.tdbMax; t += 0.5) {
        const w = getWFromTdbRh(t, rh, pressure);
        if (w <= bounds.wMax && w >= bounds.wMin) {
          pts.push(coordToPixel(t, w));
        } else if (pts.length > 0 && pts[pts.length - 1][1] > margin.top) {
          let low = t - 0.5;
          let high = t;
          for (let iter = 0; iter < 8; iter++) {
            const mid = (low + high) / 2;
            if (getWFromTdbRh(mid, rh, pressure) < bounds.wMax) {
              low = mid;
            } else {
              high = mid;
            }
          }
          pts.push(coordToPixel((low + high) / 2, bounds.wMax));
          break;
        }
      }
      if (pts.length > 1) {
        rhCurves.push({
          rh,
          path: `M ${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' L ')}`,
        });
      }
    }

    // 3. Wet-Bulb Temperature lines (Twb)
    const twbLines: Array<{ twb: number; path: string }> = [];
    for (let twb = -10; twb <= 40; twb += 5) {
      const pts: Array<[number, number]> = [];
      const wSat = getSaturationHumidityRatio(twb, pressure);

      if (wSat <= bounds.wMax && wSat >= bounds.wMin) {
        pts.push(coordToPixel(twb, wSat));
      }

      for (let t = twb + 0.5; t <= bounds.tdbMax; t += 0.5) {
        const w = getWFromTdbTwb(t, twb, pressure);
        if (w >= bounds.wMin && w <= bounds.wMax) {
          if (pts.length === 0) {
            let low = t - 0.5;
            let high = t;
            for (let iter = 0; iter < 8; iter++) {
              const mid = (low + high) / 2;
              if (getWFromTdbTwb(mid, twb, pressure) > bounds.wMax) {
                low = mid;
              } else {
                high = mid;
              }
            }
            pts.push(coordToPixel((low + high) / 2, bounds.wMax));
          }
          pts.push(coordToPixel(t, w));
        }
      }
      if (pts.length > 1) {
        twbLines.push({
          twb,
          path: `M ${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' L ')}`,
        });
      }
    }

    // 4. Specific Enthalpy lines (h: 10 to 140 kJ/kg)
    const enthalpyLines: Array<{ h: number; path: string }> = [];
    for (let h = 10; h <= 140; h += 10) {
      // Find where this enthalpy line intersects the 100% saturation curve
      let lowT = -10;
      let highT = 60;
      for (let iter = 0; iter < 16; iter++) {
        const midT = (lowT + highT) / 2;
        const ws = getSaturationHumidityRatio(midT, pressure);
        if (getEnthalpy(midT, ws) < h) {
          lowT = midT;
        } else {
          highT = midT;
        }
      }
      const tSat = (lowT + highT) / 2;
      const wSat = getSaturationHumidityRatio(tSat, pressure);

      const pts: Array<[number, number]> = [];
      // Start directly on the saturation curve (aligned with outer perimeter scale)
      if (tSat <= bounds.tdbMax && wSat <= bounds.wMax * 1.05 && wSat >= bounds.wMin) {
        pts.push(coordToPixel(tSat, Math.min(bounds.wMax, wSat)));
      }

      // Step across dry-bulb temperature only below saturation envelope
      const startT = Math.max(bounds.tdbMin, tSat);
      for (let t = startT + 0.5; t <= bounds.tdbMax; t += 0.5) {
        const w = getWFromEnthalpy(t, h);
        if (w >= bounds.wMin && w <= bounds.wMax) {
          pts.push(coordToPixel(t, w));
        }
      }
      if (pts.length > 1) {
        enthalpyLines.push({
          h,
          path: `M ${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' L ')}`,
        });
      }
    }

    // 5. Specific Volume lines (v: 0.78 to 0.96 m³/kg)
    const volumeLines: Array<{ v: number; path: string }> = [];
    for (let v = 0.78; v <= 0.98; v += 0.02) {
      const pts: Array<[number, number]> = [];
      for (let t = bounds.tdbMin; t <= bounds.tdbMax; t += 1) {
        const tK = t + 273.15;
        const Rda = 287.058;
        const pPa = pressure * 1000;
        const w = Math.max(0, (v * pPa) / (461.5 * tK) - (Rda / 461.5));
        if (w >= bounds.wMin && w <= bounds.wMax) {
          pts.push(coordToPixel(t, w));
        }
      }
      if (pts.length > 1) {
        volumeLines.push({
          v: Number(v.toFixed(2)),
          path: `M ${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' L ')}`,
        });
      }
    }

    // Comfort Polygons
    const buildComfortPoly = (ptsList: Array<{ tdb: number; rh?: number; w?: number }>) => {
      const pts = ptsList.map((p) => {
        const w = p.w !== undefined ? p.w : getWFromTdbRh(p.tdb, p.rh ?? 50, pressure);
        return coordToPixel(p.tdb, Math.min(bounds.wMax, Math.max(bounds.wMin, w)));
      });
      return pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    };

    const summerComfortPoly = buildComfortPoly(ASHRAE55_SUMMER);
    const winterComfortPoly = buildComfortPoly(ASHRAE55_WINTER);

    const isEnWinter = layers.comfortEnSeason === 'winter';
    const enCat1Poly = buildComfortPoly(
      isEnWinter ? UNE_EN_16798_CAT1_WINTER : UNE_EN_16798_CAT1_SUMMER
    );
    const enCat2Poly = buildComfortPoly(
      isEnWinter ? UNE_EN_16798_CAT2_WINTER : UNE_EN_16798_CAT2_SUMMER
    );
    const enCat3Poly = buildComfortPoly(
      isEnWinter ? UNE_EN_16798_CAT3_WINTER : UNE_EN_16798_CAT3_SUMMER
    );

    return {
      satPath,
      rhCurves,
      twbLines,
      enthalpyLines,
      volumeLines,
      summerComfortPoly,
      winterComfortPoly,
      enCat1Poly,
      enCat2Poly,
      enCat3Poly,
    };
  }, [bounds, coordToPixel, pressure, layers.comfortEnSeason]);

  // Technical Theme Styling Definition
  const themeStyles = useMemo(() => {
    const activeTheme = projectorHighContrast ? 'valcon_color' : chartTheme;
    if (activeTheme === 'ashrae_classic') {
      return {
        canvasBg: '#FEFEFA',
        plotBg: '#FAF9F4',
        frameStroke: '#15803D',
        gridTdbMajor: '#86EFAC',
        gridTdbMinor: '#DCFCE7',
        gridWMajor: '#86EFAC',
        gridWMinor: '#DCFCE7',
        satStroke: '#15803D',
        satWidth: 2.4,
        rhStroke: '#166534',
        rhMajorWidth: 1.8,
        rhMinorWidth: 1.1,
        twbStroke: '#15803D',
        twbWidth: 1.1,
        twbDash: '4,2',
        enthalpyStroke: '#14532D',
        enthalpyWidth: 1.0,
        volumeStroke: '#166534',
        volumeWidth: 0.9,
        volumeDash: '6,3',
        deviationStroke: '#D97706',
        axisLine: '#15803D',
        axisText: '#14532D',
        axisLabel: '#14532D',
        titleColor: '#14532D',
        hudBg: 'rgba(254, 254, 250, 0.95)',
        hudBorder: 'rgba(21, 128, 61, 0.4)',
        hudText: '#14532D',
        isDark: false,
      };
    } else if (activeTheme === 'valcon_color') {
      return {
        canvasBg: '#FFFFFF',
        plotBg: '#F8FAFC',
        frameStroke: '#0F172A',
        gridTdbMajor: '#94A3B8',
        gridTdbMinor: '#E2E8F0',
        gridWMajor: '#94A3B8',
        gridWMinor: '#E2E8F0',
        satStroke: '#0284C7',
        satWidth: 2.5,
        rhStroke: '#7C3AED',
        rhMajorWidth: 1.8,
        rhMinorWidth: 1.2,
        twbStroke: '#16A34A',
        twbWidth: 1.2,
        twbDash: undefined,
        enthalpyStroke: '#0284C7',
        enthalpyWidth: 1.0,
        volumeStroke: '#B45309',
        volumeWidth: 1.0,
        volumeDash: '6,3',
        deviationStroke: '#EA580C',
        axisLine: '#0F172A',
        axisText: '#0F172A',
        axisLabel: '#0F172A',
        titleColor: '#0F172A',
        hudBg: 'rgba(255, 255, 255, 0.95)',
        hudBorder: 'rgba(2, 132, 199, 0.4)',
        hudText: '#0F172A',
        isDark: false,
      };
    } else {
      // dark_blueprint
      return {
        canvasBg: '#0A0A0C',
        plotBg: '#090D16',
        frameStroke: '#334155',
        gridTdbMajor: '#1E293B',
        gridTdbMinor: '#131B2E',
        gridWMajor: '#1E293B',
        gridWMinor: '#131B2E',
        satStroke: '#38BDF8',
        satWidth: 2.5,
        rhStroke: '#0284C7',
        rhMajorWidth: 1.8,
        rhMinorWidth: 1.2,
        twbStroke: '#1E40AF',
        twbWidth: 1.2,
        twbDash: undefined,
        enthalpyStroke: '#334155',
        enthalpyWidth: 1.0,
        volumeStroke: '#1E3A5F',
        volumeWidth: 1.0,
        volumeDash: '5,3',
        deviationStroke: '#F59E0B',
        axisLine: '#64748B',
        axisText: '#94A3B8',
        axisLabel: '#E2E8F0',
        titleColor: '#F8FAFC',
        hudBg: 'rgba(15, 23, 42, 0.95)',
        hudBorder: 'rgba(56, 189, 248, 0.4)',
        hudText: '#F8FAFC',
        isDark: true,
      };
    }
  }, [chartTheme, projectorHighContrast]);

  // Enthalpy Deviation Curves (curvas de desviación entálpica)
  const enthalpyDeviations = useMemo(() => {
    return computeEnthalpyDeviations(pressure, bounds.tdbMin, bounds.tdbMax, bounds.wMin, bounds.wMax);
  }, [pressure, bounds.tdbMin, bounds.tdbMax, bounds.wMin, bounds.wMax]);

  // Deduplicate points: remove duplicate IDs or coincident points with identical name/coords
  const deduplicatedPoints = useMemo(() => {
    const seenIds = new Set<string>();
    const seenKeys = new Set<string>();
    return points.filter((pt) => {
      if (seenIds.has(pt.id)) return false;
      const key = `${pt.name}_${pt.tdb.toFixed(2)}_${pt.w.toFixed(5)}`;
      if (seenKeys.has(key)) return false;
      seenIds.add(pt.id);
      seenKeys.add(key);
      return true;
    });
  }, [points]);

  // Pixel coordinates and metadata for all active points
  const pointPixels = useMemo(() => {
    return deduplicatedPoints.map((pt) => {
      const [px, py] = coordToPixel(pt.tdb, pt.w);
      return { id: pt.id, px, py, point: pt };
    });
  }, [deduplicatedPoints, coordToPixel]);

  // Process line segments in pixel coordinates
  const processSegments = useMemo(() => {
    return processes
      .map((proc) => {
        const from = points.find((p) => p.id === proc.fromPointId);
        const to = points.find((p) => p.id === proc.toPointId);
        if (!from || !to) return null;
        const [x1, y1] = coordToPixel(from.tdb, from.w);
        const [x2, y2] = coordToPixel(to.tdb, to.w);
        return { id: proc.id, proc, x1, y1, x2, y2 };
      })
      .filter((s): s is { id: string; proc: ProcessConnection; x1: number; y1: number; x2: number; y2: number } => s !== null);
  }, [processes, points, coordToPixel]);

  // Intelligent Collision-Free Layout Engine for Points and Processes Labels
  const labelLayout = useMemo(() => {
    const minPlotX = margin.left + 8;
    const maxPlotX = margin.left + plotWidth - 8;
    const minPlotY = margin.top + 8;
    const maxPlotY = margin.top + plotHeight - 8;

    // Precompute pixel positions of points
    const pointPixels = new Map<string, [number, number]>();
    points.forEach((pt) => {
      pointPixels.set(pt.id, coordToPixel(pt.tdb, pt.w));
    });

    // Precompute line segments for all visible processes
    const procSegments: Array<{
      id: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      midX: number;
      midY: number;
      nx: number;
      ny: number;
      len: number;
    }> = [];

    processes.forEach((proc) => {
      const p1 = pointPixels.get(proc.fromPointId);
      const p2 = pointPixels.get(proc.toPointId);
      if (!p1 || !p2) return;
      const dx = p2[0] - p1[0];
      const dy = p2[1] - p1[1];
      const len = Math.hypot(dx, dy);
      const nx = len > 0 ? -dy / len : 0;
      const ny = len > 0 ? dx / len : 0;
      procSegments.push({
        id: proc.id,
        x1: p1[0],
        y1: p1[1],
        x2: p2[0],
        y2: p2[1],
        midX: (p1[0] + p2[0]) / 2,
        midY: (p1[1] + p2[1]) / 2,
        nx,
        ny,
        len,
      });
    });

    // 1. PLACE PROCESS POWER BADGES (offset perpendicularly so they NEVER sit on top of process lines or points)
    const placedProcessLabels: PlacedProcessLabel[] = [];
    const occupiedRects: Array<{ x: number; y: number; w: number; h: number }> = [];

    procSegments.forEach((seg) => {
      const width = 64;
      const height = 18;

      const candidates: Array<{
        boxX: number;
        boxY: number;
        cx: number;
        cy: number;
        cost: number;
        hasLeader: boolean;
        dist: number;
      }> = [];

      const normalDistances = [18, -18, 28, -28, 38, -38];
      const tRatios = [0.5, 0.4, 0.6];

      for (const t of tRatios) {
        const baseX = seg.x1 + t * (seg.x2 - seg.x1);
        const baseY = seg.y1 + t * (seg.y2 - seg.y1);

        for (const dist of normalDistances) {
          const cx = baseX + dist * seg.nx;
          const cy = baseY + dist * seg.ny;
          const boxX = cx - width / 2;
          const boxY = cy - height / 2;

          let cost = Math.abs(dist) * 2;

          // Boundary check
          if (boxX < minPlotX || boxX + width > maxPlotX || boxY < minPlotY || boxY + height > maxPlotY) {
            cost += 1000000;
          }

          // Must NOT intersect ANY process line
          for (const s of procSegments) {
            if (segmentIntersectsRect(s.x1, s.y1, s.x2, s.y2, boxX, boxY, width, height)) {
              cost += 200000;
            }
          }

          // Must NOT overlap any state point
          for (const [, [px, py]] of pointPixels) {
            if (pointNearRect(px, py, boxX, boxY, width, height, 12)) {
              cost += 500000;
            }
          }

          // Must NOT overlap already placed process badges
          for (const occ of occupiedRects) {
            const overlap = rectOverlapArea(boxX, boxY, width, height, occ.x, occ.y, occ.w, occ.h);
            if (overlap > 0) {
              cost += 1000000 + overlap * 50;
            }
          }

          candidates.push({
            boxX,
            boxY,
            cx,
            cy,
            cost,
            hasLeader: Math.abs(dist) > 22,
            dist,
          });
        }
      }

      // Pick candidate with minimum cost
      candidates.sort((a, b) => a.cost - b.cost);
      const best = candidates[0] || {
        boxX: seg.midX - width / 2,
        boxY: seg.midY - height / 2,
        cx: seg.midX,
        cy: seg.midY,
        cost: 0,
        hasLeader: false,
        dist: 0,
      };

      occupiedRects.push({ x: best.boxX, y: best.boxY, w: width, h: height });

      placedProcessLabels.push({
        processId: seg.id,
        boxX: best.boxX,
        boxY: best.boxY,
        width,
        height,
        cx: best.cx,
        cy: best.cy,
        hasLeader: best.hasLeader,
        leaderStartX: seg.midX,
        leaderStartY: seg.midY,
        leaderEndX: best.cx,
        leaderEndY: best.dist > 0 ? best.boxY : best.boxY + height,
      });
    });

    // 2. PLACE STATE POINT LABELS (Anti-overlap & anti-line collision)
    const placedPointLabels: PlacedPointLabel[] = [];

    points.forEach((pt) => {
      const p = pointPixels.get(pt.id);
      if (!p) return;
      const [px, py] = p;

      // Clean, compact point designation on chart canvas (e.g. P1, P2, E, R, M) as requested by user
      const labelText = getPointDesignation(pt.name);
      const width = Math.max(28, labelText.length * 8 + 18);
      const height = 18;

      // 8 radial directions (angles in radians)
      const angles = [
        -Math.PI / 4,       // Top-Right (preferred default)
        -3 * Math.PI / 4,   // Top-Left
        -Math.PI / 2,       // Top
        Math.PI / 4,        // Bottom-Right
        3 * Math.PI / 4,    // Bottom-Left
        0,                  // Right
        Math.PI / 2,        // Bottom
        Math.PI,            // Left
      ];

      // Radial distances from point
      const distances = [22, 34, 48, 64, 80];

      const candidates: Array<{
        boxX: number;
        boxY: number;
        cx: number;
        cy: number;
        cost: number;
        dist: number;
      }> = [];

      for (const dist of distances) {
        for (const angle of angles) {
          const cx = px + dist * Math.cos(angle);
          const cy = py + dist * Math.sin(angle);
          const boxX = cx - width / 2;
          const boxY = cy - height / 2;

          let cost = dist * 2; // small penalty for larger distance

          // Preference for Top-Right or Top
          if (angle === -Math.PI / 4) cost -= 15;
          if (angle === -Math.PI / 2) cost -= 10;

          // Boundary penalty
          if (boxX < minPlotX) cost += 1000000 + (minPlotX - boxX) * 1000;
          if (boxX + width > maxPlotX) cost += 1000000 + (boxX + width - maxPlotX) * 1000;
          if (boxY < minPlotY) cost += 1000000 + (minPlotY - boxY) * 1000;
          if (boxY + height > maxPlotY) cost += 1000000 + (boxY + height - maxPlotY) * 1000;

          // Must NOT overlap any state point circle
          for (const [otherId, [otherPx, otherPy]] of pointPixels) {
            if (otherId === pt.id) {
              if (pointNearRect(otherPx, otherPy, boxX, boxY, width, height, 6)) {
                cost += 300000;
              }
            } else {
              if (pointNearRect(otherPx, otherPy, boxX, boxY, width, height, 14)) {
                cost += 1000000;
              }
            }
          }

          // Must NOT intersect ANY process transformation line
          for (const s of procSegments) {
            if (segmentIntersectsRect(s.x1, s.y1, s.x2, s.y2, boxX, boxY, width, height)) {
              cost += 500000;
            } else {
              const dToLine = distanceToSegment(cx, cy, s.x1, s.y1, s.x2, s.y2);
              if (dToLine < height / 2 + 6) {
                cost += 100000;
              }
            }
          }

          // Must NOT overlap ANY occupied label rectangle (point labels or process badges)
          for (const occ of occupiedRects) {
            const overlap = rectOverlapArea(boxX, boxY, width, height, occ.x, occ.y, occ.w, occ.h);
            if (overlap > 0) {
              cost += 1000000 + overlap * 50;
            }
          }

          // Leader line should avoid crossing other state points
          const leaderEndX = Math.max(boxX, Math.min(boxX + width, px));
          const leaderEndY = Math.max(boxY, Math.min(boxY + height, py));
          for (const [otherId, [otherPx, otherPy]] of pointPixels) {
            if (otherId !== pt.id) {
              const d = distanceToSegment(otherPx, otherPy, px, py, leaderEndX, leaderEndY);
              if (d < 12) cost += 100000;
            }
          }

          candidates.push({
            boxX,
            boxY,
            cx,
            cy,
            cost,
            dist,
          });
        }
      }

      // Pick candidate with minimum cost
      candidates.sort((a, b) => a.cost - b.cost);
      const best = candidates[0] || {
        boxX: px + 12,
        boxY: py - 12 - height,
        cx: px + 12 + width / 2,
        cy: py - 12 - height / 2,
        cost: 0,
        dist: 22,
      };

      occupiedRects.push({ x: best.boxX, y: best.boxY, w: width, h: height });

      // Leader line coordinates
      const dx = best.cx - px;
      const dy = best.cy - py;
      const dLen = Math.hypot(dx, dy) || 1;
      const lineStartX = px + (dx / dLen) * 8;
      const lineStartY = py + (dy / dLen) * 8;
      const lineEndX = Math.max(best.boxX, Math.min(best.boxX + width, px));
      const lineEndY = Math.max(best.boxY, Math.min(best.boxY + height, py));
      const hasLeader = best.dist > 18;

      placedPointLabels.push({
        pointId: pt.id,
        boxX: best.boxX,
        boxY: best.boxY,
        width,
        height,
        lineStartX,
        lineStartY,
        lineEndX,
        lineEndY,
        hasLeader,
      });
    });

    return {
      placedPointLabels,
      placedProcessLabels,
    };
  }, [points, processes, coordToPixel, plotWidth, plotHeight, margin]);

  return (
    <div
      ref={chartContainerRef}
      className={`relative w-full h-full flex flex-col select-none overflow-hidden rounded-xl border transition-all ${
        isMaximized && !teachingMode ? 'fixed inset-0 z-50 w-screen h-screen rounded-none border-0' : ''
      }`}
      style={{
        backgroundColor: themeStyles.canvasBg,
        borderColor: themeStyles.frameStroke,
      }}
    >


      {/* Top Floating Glassmorphism Controls Toolbar */}
      <div className="absolute top-2 left-3 z-50 flex flex-wrap items-center gap-1.5 bg-[#0a0a0c]/90 backdrop-blur-md px-3 py-1.5 rounded-xl border border-[rgba(255,255,255,0.15)] text-xs shadow-2xl">
        {!teachingMode && (
          <>
            <span className="text-white font-primary font-bold text-xs">
              {chartType === 'carrier' ? 'Diagrama Carrier (ASHRAE)' : 'Diagrama Mollier (h-x)'}
            </span>
            <span className="text-slate-600">|</span>
            <span className="font-mono text-[#fbbf24] font-semibold">P = {pressure.toFixed(1)} kPa</span>
            <div className="h-4 w-[1px] bg-slate-700 mx-0.5" />
          </>
        )}

        {/* ASHRAE Protractor Toggle */}
        <button
          onClick={handleToggleProtractor}
          className={`flex items-center gap-1 px-2 py-0.5 rounded-[6px] text-xs font-semibold transition-all ${
            showProtractor
              ? 'bg-[#15803D]/25 text-[#4ade80] border border-[#15803D]/50'
              : 'text-[#94a3b8] hover:text-white hover:bg-white/10'
          }`}
          title="Transportador de Factor de Calor Sensible (SHR / Sensible Heat Ratio)"
        >
          <Compass className="w-3.5 h-3.5" />
          <span className={isSplitView ? 'hidden' : 'hidden xl:inline'}>Transportador SHR</span>
        </button>

        {/* Active SHR Indicator & Quick Presets */}
        {showProtractor && (() => {
          const refPt = getAshraeReferencePoint(pressure);
          const targetPt = selectedPointId
            ? points.find((p) => p.id === selectedPointId) || { id: 'ref', name: 'Punto Ref. ASHRAE (24°C / 50%)', tdb: refPt.tdb, w: refPt.w }
            : { id: 'ref', name: 'Punto Ref. ASHRAE (24°C / 50%)', tdb: refPt.tdb, w: refPt.w };
          const toolbarAdp = activeSHR !== null && activeSHR > 0 && activeSHR <= 1.0
            ? calculateADP(targetPt.tdb, targetPt.w, activeSHR, pressure)
            : null;

          return (
            <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-[6px] bg-amber-950/40 border border-amber-800/40 text-amber-300 text-xs font-mono animate-fadeIn">
              <span className="font-semibold text-amber-400 text-[11px]">
                {activeSHR !== null ? `SHR: ${activeSHR.toFixed(2)}` : 'FCS/SHR:'}
              </span>
              <div className="flex items-center gap-0.5">
                {[0.65, 0.70, 0.75, 0.80, 0.85, 0.90, 1.00].map((preset) => (
                  <button
                    key={preset}
                    onClick={() => setSelectedSHR((prev) => (prev === preset ? null : preset))}
                    className={`px-1 py-0.2 text-[10px] font-semibold rounded transition-colors ${
                      selectedSHR === preset
                        ? 'bg-amber-400 text-slate-950 font-bold shadow'
                        : 'hover:bg-amber-900/60 text-amber-200/90'
                    }`}
                    title={`Fijar recta de maniobra con SHR = ${preset.toFixed(2)}`}
                  >
                    {preset === 1 ? '1.0' : preset.toFixed(2).replace('0.', '.')}
                  </button>
                ))}
              </div>
              {toolbarAdp && (
                <span className="hidden lg:inline text-[10px] text-amber-300/90 bg-amber-900/30 px-1.5 py-0.5 rounded border border-amber-700/30">
                  ADP: {toolbarAdp.tdbAdp.toFixed(1)}°C
                </span>
              )}
              {selectedSHR !== null && (
                <button
                  onClick={() => setSelectedSHR(null)}
                  className="text-amber-400 hover:text-white ml-0.5 p-0.5 rounded hover:bg-amber-900/60 transition-colors"
                  title="Borrar selección de SHR"
                >
                  ✕
                </button>
              )}
            </div>
          );
        })()}

        {/* Zoom Out */}
        <button
          onClick={handleZoomOut}
          className="p-1 rounded text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          title="Alejar (Zoom Out)"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>

        {/* Manual Zoom Value Input & Double Click 100% Reset */}
        <div className="flex items-center mx-0.5">
          {isEditingZoom ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = parseFloat(zoomInputValue);
                if (!isNaN(parsed) && parsed > 0) {
                  handleSetZoom(parsed);
                }
                setIsEditingZoom(false);
              }}
              className="flex items-center"
            >
              <input
                autoFocus
                type="text"
                value={zoomInputValue}
                onChange={(e) => setZoomInputValue(e.target.value)}
                onBlur={() => {
                  const parsed = parseFloat(zoomInputValue);
                  if (!isNaN(parsed) && parsed > 0) {
                    handleSetZoom(parsed);
                  }
                  setIsEditingZoom(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setIsEditingZoom(false);
                  }
                }}
                className="w-11 px-1 py-0.5 text-[11px] font-mono font-bold text-center bg-black border border-amber-400 rounded text-amber-300 focus:outline-none shadow-[0_0_8px_rgba(251,191,36,0.5)]"
                placeholder="100"
              />
              <span className="text-[10px] font-mono text-amber-400 ml-0.5">%</span>
            </form>
          ) : (
            <button
              type="button"
              onClick={handleZoomBadgeClick}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (zoomClickTimerRef.current !== null) {
                  window.clearTimeout(zoomClickTimerRef.current);
                  zoomClickTimerRef.current = null;
                }
                handleSetZoom100();
              }}
              className="text-[11px] font-mono font-bold text-slate-300 hover:text-amber-300 px-1.5 py-0.5 rounded bg-slate-900/70 hover:bg-slate-800 border border-slate-700/60 hover:border-amber-400/50 min-w-[38px] text-center select-none transition-all cursor-pointer"
              title="Doble clic rápido para zoom 100% · Clic para escribir zoom manualmente"
            >
              {Math.round((viewBoxWidth / viewBox.width) * 100)}%
            </button>
          )}
        </div>

        {/* Zoom In */}
        <button
          onClick={handleZoomIn}
          disabled={isPanZoomLocked}
          className={`p-1 rounded transition-colors ${
            isPanZoomLocked
              ? 'opacity-40 cursor-not-allowed text-slate-500'
              : 'text-slate-300 hover:text-white hover:bg-slate-800'
          }`}
          title={isPanZoomLocked ? 'Zoom bloqueado' : 'Acercar (Zoom In)'}
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>

        <div className="h-4 w-[1px] bg-slate-700 mx-0.5" />

        {/* Lock / Unlock Zoom and Pan button */}
        <button
          type="button"
          onClick={togglePanZoomLocked}
          className={`flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-semibold transition-all cursor-pointer ${
            isPanZoomLocked
              ? 'bg-amber-400 text-black shadow-[0_0_12px_rgba(251,191,36,0.4)] font-bold ring-1 ring-amber-300'
              : 'text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60'
          }`}
          title={
            isPanZoomLocked
              ? 'Zoom y Paneo BLOQUEADOS · Clic para desbloquear (Permite mover puntos con precisión en pantallas táctiles sin desplazar el diagrama)'
              : 'Bloquear Zoom y Paneo · Fija la vista para mover puntos en pantalla táctil cómodamente sin que el diagrama se mueva'
          }
        >
          {isPanZoomLocked ? (
            <Lock className="w-3.5 h-3.5 text-black" />
          ) : (
            <Unlock className="w-3.5 h-3.5 text-slate-400" />
          )}
          <span className={isSplitView ? 'hidden sm:inline' : 'inline'}>
            {isPanZoomLocked ? 'Bloqueado' : 'Bloquear'}
          </span>
        </button>

        {/* Pizarra Digital Interactiva (PDI) Whiteboard Annotation Tools */}
        <button
          type="button"
          onClick={() => setShowWhiteboard((prev) => !prev)}
          className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded text-xs font-semibold transition-all cursor-pointer ${
            showWhiteboard
              ? 'bg-amber-400 text-black shadow-[0_0_12px_rgba(251,191,36,0.4)] font-bold ring-1 ring-amber-300'
              : 'text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60'
          }`}
          title="Herramientas de Pizarra Digital Interactiva (PDI): Rotulador, subrayador, puntero láser y borrador"
        >
          <Pen className="w-3.5 h-3.5 text-current" />
          <span className={isSplitView ? 'hidden sm:inline' : 'inline'}>Pizarra</span>
        </button>

        <div className="h-4 w-[1px] bg-slate-700 mx-0.5" />

        {/* Center Diagram */}
        <button
          onClick={handleCenterDiagram}
          className="flex items-center gap-1.5 px-2.5 py-0.5 rounded text-xs font-semibold text-cyan-300 bg-cyan-950/40 border border-cyan-800/40 hover:bg-cyan-900/50 hover:text-white transition-colors cursor-pointer"
          title="Centrar el diagrama psicrométrico en la pantalla"
        >
          <Crosshair className="w-3.5 h-3.5 text-cyan-400" />
          <span className={isSplitView ? 'hidden sm:inline' : 'inline'}>Centrar</span>
        </button>

        {/* Reset 1:1 Default */}
        <button
          onClick={handleResetBounds}
          className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          title="Restablecer diagrama estándar al 100% centrado (-10°C a 55°C)"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>

        {/* Toggle Hide/Show Value Labels on Diagram (3 Estados: 1. Sin etiquetas, 2. Tbs y w [por defecto], 3. Todas) */}
        <button
          onClick={handleCycleLabelMode}
          className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded text-xs font-semibold transition-all cursor-pointer ${
            labelMode === 'basic'
              ? 'bg-amber-400 text-black shadow font-bold ring-1 ring-amber-300'
              : labelMode === 'all'
              ? 'bg-emerald-500 text-black shadow font-bold ring-1 ring-emerald-300'
              : 'text-slate-400 hover:text-white hover:bg-slate-800 border border-slate-700/60'
          }`}
          title={
            labelMode === 'basic'
              ? 'Estado 2: Mostrando etiquetas de Tbs y humedad específica (Por defecto) · Clic para mostrar todas las etiquetas'
              : labelMode === 'all'
              ? 'Estado 3: Mostrando todas las etiquetas de propiedades · Clic para ocultar etiquetas'
              : 'Estado 1: Etiquetas ocultadas · Clic para mostrar etiquetas de Tbs y w'
          }
        >
          {labelMode === 'none' ? (
            <EyeOff className="w-3.5 h-3.5 text-slate-400" />
          ) : (
            <Eye className="w-3.5 h-3.5 text-black" />
          )}
          <span className={isSplitView ? 'hidden sm:inline' : 'inline'}>
            {labelMode === 'basic' && 'Etiquetas: Tbs y w'}
            {labelMode === 'all' && 'Etiquetas: Todas'}
            {labelMode === 'none' && 'Ocultar Etiquetas'}
          </span>
        </button>

        {/* Toggle Floating Layers Window (Ventana de Capas del Diagrama) */}
        {onToggleLayer && (
          <button
            onClick={() => setShowLayersWindow((prev) => !prev)}
            className={`flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold transition-all cursor-pointer ${
              showLayersWindow
                ? 'bg-amber-400 text-black shadow font-extrabold ring-1 ring-amber-300'
                : 'text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60'
            }`}
            title="Abrir ventana flotante de capas del diagrama (Líneas, Escalas, Confort)"
          >
            <Layers className={`w-3.5 h-3.5 ${showLayersWindow ? 'text-black' : 'text-amber-400'}`} />
            <span className={isSplitView ? 'hidden sm:inline' : 'inline'}>Capas</span>
          </button>
        )}

        {/* Modo Pantalla Completa PDI (Unificado con Pizarra y PDI) */}
        <button
          onClick={isMaximized ? handleExitPdi : handleTogglePdiFullscreen}
          className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded text-xs font-semibold transition-all cursor-pointer ${
            isMaximized
              ? 'bg-amber-400 text-black shadow font-extrabold ring-1 ring-amber-300'
              : 'text-amber-300 bg-amber-950/40 border border-amber-800/40 hover:bg-amber-900/50 hover:text-white'
          }`}
          title={
            isMaximized
              ? 'Salir de Pantalla Completa PDI (Esc) · 1. Sale de pantalla completa · 2. Restaura el diagrama · 3. Cierra la pizarra'
              : 'Modo Pantalla Completa PDI · Maximiza el diagrama a pantalla completa para clase didáctica'
          }
        >
          {isMaximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5 text-amber-400" />}
          <span className={isSplitView ? 'hidden sm:inline' : 'inline'}>
            {isMaximized ? 'Salir PDI' : 'Pantalla Completa PDI'}
          </span>
        </button>

        {/* Toggle Unified Floating Psychrometric Window (Funde Punto + Cursor) */}
        <button
          onClick={() => setShowPointInspector((prev) => !prev)}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] text-xs font-semibold transition-all ml-1 cursor-pointer ${
            showPointInspector
              ? 'bg-amber-400/25 text-amber-300 border border-amber-400/50 shadow-sm'
              : 'text-slate-400 hover:text-white hover:bg-white/10'
          }`}
          title={showPointInspector ? 'Ocultar ventana unificada de valores psicrométricos' : 'Mostrar ventana unificada de valores psicrométricos'}
        >
          <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
          <span className="hidden sm:inline">Valores Psicrométricos</span>
        </button>

        {/* Botón Modular Acciones Psicrométricas (14 Acciones entre Puntos) */}
        <button
          onClick={() => {
            setDaikinModalPointId(selectedPointId);
            setIsDaikinModalOpen(true);
          }}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] text-xs font-semibold transition-all ml-1 cursor-pointer ${
            isDaikinModalOpen
              ? 'bg-amber-400 text-black shadow-md ring-1 ring-amber-300 font-bold'
              : 'bg-gradient-to-r from-amber-500/20 to-cyan-500/20 hover:from-amber-500/30 hover:to-cyan-500/30 text-amber-300 border border-amber-400/40 hover:text-white shadow-sm'
          }`}
          title="Acciones psicrométricas modulares entre puntos (14 procesos)"
        >
          <Zap className="w-3.5 h-3.5 text-amber-400 fill-amber-400/40" />
          <span className="hidden sm:inline">Acciones</span>
          <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold bg-amber-400/30 text-amber-200 border border-amber-400/40">
            14
          </span>
        </button>
      </div>

      {/* Floating Isolated Process HUD Banner: Only in single-chart view, never in splitView where it is placed outside the canvas */}
      {!isSplitView && isolatedProcessInfo && (
        <div className="absolute top-11 right-3 max-w-xl z-30 flex flex-wrap items-center justify-between gap-2 bg-slate-950/95 border border-cyan-500/50 rounded-xl px-3 py-1.5 shadow-2xl backdrop-blur-md text-xs font-mono animate-in fade-in duration-200">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-cyan-950/80 border border-cyan-500/50 text-cyan-300 font-bold">
              <Target className="w-3.5 h-3.5 text-cyan-400 animate-pulse" />
              <span>{isolatedProcessInfo.moduleName}</span>
            </div>

            {isolatedProcessInfo.isPassive ? (
              <span className="text-amber-300 text-[11px] bg-amber-950/50 border border-amber-800/40 px-2 py-0.5 rounded">
                Módulo Pasivo (Isentálpico: ΔT=0, Δw=0) · ΔP: {isolatedProcessInfo.pressureDropPa ?? 0} Pa
              </span>
            ) : (
              <div className="flex items-center gap-2 text-[11px] text-slate-300 flex-wrap">
                <span className="text-slate-400">
                  {isolatedProcessInfo.entryPoint.name}: <strong className="text-cyan-300">{isolatedProcessInfo.entryPoint.tdb.toFixed(1)}°C, {isolatedProcessInfo.entryPoint.rh.toFixed(0)}%</strong>
                </span>
                <span className="text-cyan-400 font-bold">→</span>
                <span className="text-slate-400">
                  {isolatedProcessInfo.exitPoint.name}: <strong className="text-cyan-300">{isolatedProcessInfo.exitPoint.tdb.toFixed(1)}°C, {isolatedProcessInfo.exitPoint.rh.toFixed(0)}%</strong>
                </span>
                <span className="text-slate-600">|</span>
                <span>
                  ΔT: <strong className={isolatedProcessInfo.exitPoint.tdb - isolatedProcessInfo.entryPoint.tdb < 0 ? 'text-cyan-400' : 'text-rose-400'}>
                    {isolatedProcessInfo.exitPoint.tdb - isolatedProcessInfo.entryPoint.tdb > 0 ? '+' : ''}{(isolatedProcessInfo.exitPoint.tdb - isolatedProcessInfo.entryPoint.tdb).toFixed(1)}°C
                  </strong>
                </span>
                <span>
                  Δw: <strong className="text-emerald-400">
                    {((isolatedProcessInfo.exitPoint.w - isolatedProcessInfo.entryPoint.w) * 1000).toFixed(2)} g/kg
                  </strong>
                </span>
                {isolatedProcessInfo.process && (
                  <span>
                    Q: <strong className="text-amber-400">{Math.abs(isolatedProcessInfo.process.qTotal).toFixed(1)} kW</strong>
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 ml-auto">
            <button
              onClick={() => setDimOtherProcesses(!dimOtherProcesses)}
              className="px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[10px] text-slate-300 flex items-center gap-1 transition-colors cursor-pointer"
              title={dimOtherProcesses ? "Ocultar por completo las demás transformaciones" : "Mostrar el resto del ciclo atenuado"}
            >
              {dimOtherProcesses ? <EyeOff className="w-3 h-3 text-cyan-400" /> : <Eye className="w-3 h-3 text-slate-400" />}
              <span>{dimOtherProcesses ? "Solo este proceso" : "Ver contexto"}</span>
            </button>

            {isolatedProcessInfo.onClearIsolation && (
              <button
                onClick={isolatedProcessInfo.onClearIsolation}
                className="px-2 py-0.5 rounded bg-rose-950/70 hover:bg-rose-900 border border-rose-800/60 text-[10px] text-rose-300 font-bold transition-colors cursor-pointer flex items-center gap-1"
                title="Volver a mostrar el ciclo completo con todas las transformaciones"
              >
                <span>✕ Ver Ciclo Completo</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Draggable, Minimizable, Maximizable & Closeable Unified Psychrometric Window (Funde Punto + Cursor) */}
      {showPointInspector && (() => {
        const selectedPt = points.find((p) => p.id === selectedPointId) || null;
        return (
          <FloatingPointWindow
            point={selectedPt}
            allPoints={points}
            onSelectPoint={onSelectPoint}
            onClose={() => setShowPointInspector(false)}
            onToggleHidePoint={onToggleHidePoint}
            onDeletePoint={onDeletePoint}
            onToggleFixParam={handleTogglePointFixParam}
            onClearFixedParams={handleClearPointFixedParams}
            onCommitParamValue={handleCommitParamValue}
            containerRef={chartContainerRef}
            units={units}
            storageKey="main_chart_point_window_pos"
            defaultPosition={{ x: 24, y: 76 }}
            cursorCoords={hoverCoords || lastHoverCoords}
            isCursorLive={Boolean(hoverCoords)}
            isDraggingPoint={Boolean(draggedPointId)}
            chartType={chartType}
            onAddPointAtCoordinates={onAddPointAtCoordinates}
            onUpdatePoint={onUpdatePoint}
            onUpdateAirflow={(pointId, vFlow, mFlow) => {
              const pt = points.find((p) => p.id === pointId);
              if (pt && onUpdatePoint) {
                onUpdatePoint({
                  ...pt,
                  volumeFlow: vFlow,
                  massFlow: mFlow,
                });
              }
            }}
            onOpenDaikinModal={() => {
              setDaikinModalPointId(selectedPointId);
              setIsDaikinModalOpen(true);
            }}
          />
        );
      })()}

      {/* Draggable, Minimizable & Closeable Layers Window (Accessible when maximized or normal) */}
      {showLayersWindow && onToggleLayer && (
        <FloatingLayersWindow
          layers={layers}
          onToggleLayer={onToggleLayer}
          onClose={() => setShowLayersWindow(false)}
          containerRef={chartContainerRef}
          defaultPosition={{ x: 24, y: 56 }}
        />
      )}

      {/* Indicador flotante cuando el zoom y paneo están bloqueados */}
      {isPanZoomLocked && (
        <div className="absolute top-11 right-3 z-40 pointer-events-none bg-amber-400/95 text-black px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1.5 shadow-xl backdrop-blur-sm border border-amber-300 select-none">
          <Lock className="w-3.5 h-3.5 text-black" />
          <span>Zoom & Paneo Bloqueados (Modo Táctil Fijo)</span>
        </div>
      )}

      {/* Banner indicador cuando hay parámetros fijados en el punto activo */}
      {selectedPointId && (() => {
        const selPt = points.find((p) => p.id === selectedPointId);
        if (!selPt || !selPt.fixedParams || selPt.fixedParams.length === 0) return null;
        return (
          <div className="absolute top-11 left-1/2 -translate-x-1/2 z-30 bg-[#0a0a0c]/95 border border-amber-400/80 rounded-xl px-3 py-1 flex items-center gap-2 text-xs text-amber-200 shadow-2xl backdrop-blur-md select-none">
            <Pin className="w-3.5 h-3.5 fill-amber-400 text-amber-400 shrink-0" />
            <span className="font-semibold text-[11px] font-mono">
              Fijado en {getPointDesignation(selPt.name)}: {selPt.fixedParams.map((p) => PARAM_LABELS_ES[p]?.short || p).join(', ')}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleClearPointFixedParams(selPt.id);
              }}
              className="text-amber-400 hover:text-white underline text-[10.5px] cursor-pointer ml-1.5 shrink-0"
              title="Desfijar todos los parámetros de este punto"
            >
              Desfijar
            </button>
          </div>
        );
      })()}

      {/* Main SVG Canvas: Diagram takes full container width and height */}
      <svg
        ref={svgRef}
        viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
        className={`w-full h-full touch-none select-none ${
          isPanZoomLocked ? 'cursor-default' : isPanning ? 'cursor-grabbing' : 'cursor-crosshair'
        }`}
        preserveAspectRatio="xMidYMid meet"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => setHoverCoords(null)}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onClick={handleSvgClick}
        onDoubleClick={() => {
          if (!isPanZoomLocked) {
            handleSetZoom100();
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setContextMenu({
            type: 'canvas',
            clientX: e.clientX,
            clientY: e.clientY,
            tdb: hoverCoords?.tdb,
            w: hoverCoords?.w,
            rh: hoverCoords?.rh,
            h: hoverCoords?.h,
            twb: hoverCoords?.twb,
          });
        }}
        style={{ touchAction: 'none' }}
      >
        <defs>
          {/* Strict plot area clipPath to guarantee zero line leaks outside plot frame */}
          <clipPath id="chart-plot-clip">
            <rect
              x={margin.left}
              y={margin.top}
              width={plotWidth}
              height={plotHeight}
            />
          </clipPath>

          {/* Arrow markers for process lines */}
          <marker
            id="process-arrow"
            viewBox="0 0 10 10"
            refX="6"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#38BDF8" />
          </marker>
          <marker
            id="process-arrow-amber"
            viewBox="0 0 10 10"
            refX="6"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#F59E0B" />
          </marker>
          <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feComposite in="SourceGraphic" in2="blur" operator="over" />
          </filter>
        </defs>

        {/* 1. Official High-Precision Vector Diagram (Carrier / Mollier) from FlyCarpet dataset */}
        {chartType === 'mollier' ? (
          <FlyCarpetMollierDiagram
            layers={{ ...layers, shrProtractor: showProtractor }}
            isDark={themeStyles.isDark}
            innerPlotTransform={innerPlotTransform}
          />
        ) : (
          <FlyCarpetCarrierDiagram
            layers={{ ...layers, shrProtractor: showProtractor }}
            isDark={themeStyles.isDark}
            innerPlotTransform={innerPlotTransform}
          />
        )}

        {/* Official ASHRAE Enthalpy Deviation Curves (Desviación Entálpica Δh) */}
        {Boolean(layers.enthalpyDeviations || showEnthalpyDeviations) && chartType === 'carrier' && (
          <g className="carrier-enthalpy-deviations pointer-events-none" clipPath="url(#chart-plot-clip)">
            {enthalpyDeviations.map((line, idx) => {
              const validPts = line.points.filter(
                (p) => p.tdb >= bounds.tdbMin && p.tdb <= bounds.tdbMax && p.w >= bounds.wMin && p.w <= bounds.wMax
              );
              if (validPts.length < 2) return null;
              const pathD = validPts
                .map((pt, i) => {
                  const [px, py] = coordToPixel(pt.tdb, pt.w);
                  return `${i === 0 ? 'M' : 'L'} ${px.toFixed(1)} ${py.toFixed(1)}`;
                })
                .join(' ');
              const midPt = validPts[Math.floor(validPts.length / 2)];
              const [lblX, lblY] = midPt ? coordToPixel(midPt.tdb, midPt.w) : [0, 0];

              return (
                <g key={`ent-dev-${idx}`} opacity={0.65}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke="#F59E0B"
                    strokeWidth="0.85"
                    strokeDasharray="2.5,2.5"
                  />
                  {midPt && (
                    <text
                      x={lblX + 2}
                      y={lblY - 2}
                      fill="#F59E0B"
                      fontSize="7.5"
                      fontFamily="JetBrains Mono"
                      fontWeight="bold"
                    >
                      Δh {line.deviation.toFixed(1)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        )}

        {/* Prominent Línea de Rocío (Curva de Saturación 100% HR) */}
        <g className="carrier-linea-de-rocio pointer-events-none" clipPath="url(#chart-plot-clip)">
          <polyline
            points={chartType === 'mollier' ? mollierSatPolylineStr : carrierSatPolylineStr}
            fill="none"
            stroke="#10B981"
            strokeWidth={teachingMode ? '3.5' : '2.5'}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={teachingMode ? 0.95 : 0.8}
            filter="drop-shadow(0 0 5px rgba(16, 185, 129, 0.7))"
          />
          {/* Label along the saturation curve (positioned close to the line without overlapping) */}
          <text
            x={chartType === 'carrier' ? 320 : 228}
            y={chartType === 'carrier' ? 438 : 412}
            fill="#10B981"
            fontSize="10"
            fontWeight="bold"
            fontFamily="Plus Jakarta Sans, sans-serif"
            letterSpacing="1"
            transform={chartType === 'carrier' ? 'rotate(-43 320, 438)' : 'rotate(-35 228, 412)'}
            filter="drop-shadow(0 1px 3px rgba(0,0,0,0.95))"
          >
            LÍNEA DE ROCÍO (100%)
          </text>
        </g>

        {/* Interactive Protractor Needle & Click/Hover Overlay for Carrier */}
        {showProtractor && chartType === 'carrier' && (
          <g className="carrier-protractor-interactive">
            {/* Transparent clickable hit area matching the exact semi-circular protractor */}
            <path
              d="M 92.6 75.6 A 102 102 0 0 0 296.6 75.6 Z"
              fill="rgba(0,0,0,0.001)"
              className="cursor-pointer"
              style={{ pointerEvents: 'all' }}
              onMouseMove={(e) => {
                if (!svgRef.current) return;
                const { x: rawPx, y: rawPy } = getSvgCursorPoint(e);
                const dx = rawPx - 194.6;
                const dy = rawPy - 75.6;
                const d = Math.hypot(dx, dy);
                if (d >= 10 && d <= 135 && dy >= -5) {
                  const alpha = Math.atan2(Math.max(0, dy), Math.max(0.0001, -dx));
                  const calculatedSHR = getCarrierSHRFromAngle(alpha, plotWidth, plotHeight, 60, 0.030);
                  const matchedTick = ASHRAE_SHR_VALUES.find((t) => Math.abs(t.shr - calculatedSHR) < 0.02);
                  const finalSHR = matchedTick ? matchedTick.shr : Number(calculatedSHR.toFixed(2));
                  setHoveredProtractorSHR(finalSHR);
                }
              }}
              onMouseLeave={() => setHoveredProtractorSHR(null)}
              onClick={(e) => {
                e.stopPropagation();
                if (hoveredProtractorSHR !== null) {
                  setSelectedSHR((prev) => (prev === hoveredProtractorSHR ? null : hoveredProtractorSHR));
                }
              }}
            />

            {/* Clickable Tick Targets on Carrier Protractor Rim */}
            {ASHRAE_SHR_VALUES.filter((t) => t.shr >= 0 && t.shr <= 1.0).map((t) => {
              const alpha = getProtractorAngle(t.shr, plotWidth, plotHeight, 60, 0.030);
              const cosA = Math.cos(alpha);
              const sinA = Math.sin(alpha);
              const tx = 194.6 - 102.0 * cosA;
              const ty = 75.6 + 102.0 * sinA;
              const isTickHovered = hoveredProtractorSHR === t.shr;
              const isTickSelected = selectedSHR === t.shr;
              const isHigh = isTickHovered || isTickSelected;

              return (
                <g
                  key={`carrier-tick-hotspot-${t.shr}`}
                  className="cursor-pointer"
                  style={{ pointerEvents: 'all' }}
                  onMouseEnter={() => setHoveredProtractorSHR(t.shr)}
                  onMouseLeave={() => setHoveredProtractorSHR(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedSHR((prev) => (prev === t.shr ? null : t.shr));
                  }}
                >
                  {/* Invisible extended click target */}
                  <circle cx={tx} cy={ty} r="7" fill="rgba(0,0,0,0.001)" />
                  {/* Highlight bead when active */}
                  {isHigh && (
                    <circle
                      cx={tx}
                      cy={ty}
                      r={isTickSelected ? '4.5' : '3.5'}
                      fill="#F59E0B"
                      stroke="#FFFFFF"
                      strokeWidth="1.2"
                      className="pointer-events-none animate-pulse"
                    />
                  )}
                </g>
              );
            })}

            {/* Active / Hovered Angle Needle on the Carrier Protractor */}
            {activeSHR !== null && (() => {
              const shr = activeSHR;
              const isCooling = shr >= 0 && shr <= 1.0;
              const alpha = getProtractorAngle(shr, plotWidth, plotHeight, 60, 0.030);
              const cosA = Math.cos(alpha);
              const sinA = Math.sin(alpha);
              const rayEndX = 194.6 - 102.0 * cosA;
              const rayEndY = 75.6 + 102.0 * sinA;
              const deltaHDeltaW = shr < 1.0 ? (2.501 / (1 - shr)).toFixed(1) : '∞';

              return (
                <g className="carrier-protractor-needle pointer-events-none">
                  {/* Origin hub */}
                  <circle cx="194.6" cy="75.6" r="4.5" fill="#F59E0B" />
                  <circle cx="194.6" cy="75.6" r="8" fill="none" stroke="#F59E0B" strokeWidth="1.5" />
                  <line x1="186.6" y1="75.6" x2="202.6" y2="75.6" stroke="#F59E0B" strokeWidth="1" />
                  <line x1="194.6" y1="67.6" x2="194.6" y2="83.6" stroke="#F59E0B" strokeWidth="1" />

                  {/* Needle ray across the 180° protractor */}
                  <line
                    x1="194.6"
                    y1="75.6"
                    x2={rayEndX}
                    y2={rayEndY}
                    stroke="#F59E0B"
                    strokeWidth="2.5"
                  />

                  {/* Pointer bead on the 180° perimeter arc */}
                  <circle cx={rayEndX} cy={rayEndY} r="5" fill="#F59E0B" stroke="#FFFFFF" strokeWidth="1.5" />
                  <circle cx={rayEndX} cy={rayEndY} r="9" fill="none" stroke="#F59E0B" strokeWidth="1" strokeDasharray="2,2" />

                  {/* Comprehensive SHR / Δh/Δw Value Tag */}
                  <g transform={`translate(${Math.max(30, Math.min(270, rayEndX + (cosA > 0.5 ? -24 : 16)))}, ${Math.min(195, rayEndY + 18)})`}>
                    <rect
                      x="-48"
                      y="-12"
                      width="96"
                      height="24"
                      rx="4"
                      fill={themeStyles.isDark ? 'rgba(15,23,42,0.96)' : 'rgba(255,255,255,0.96)'}
                      stroke="#F59E0B"
                      strokeWidth="1.2"
                      filter="drop-shadow(0 2px 5px rgba(0,0,0,0.5))"
                    />
                    <text
                      x="0"
                      y="-1"
                      textAnchor="middle"
                      fill="#F59E0B"
                      fontSize="9"
                      fontWeight="bold"
                      fontFamily="monospace"
                    >
                      SHR {shr.toFixed(2)}
                    </text>
                    <text
                      x="0"
                      y="9"
                      textAnchor="middle"
                      fill={themeStyles.isDark ? '#94A3B8' : '#475569'}
                      fontSize="7"
                      fontFamily="monospace"
                    >
                      Δh/Δw = {deltaHDeltaW} kJ/g
                    </text>
                  </g>
                </g>
              );
            })()}
          </g>
        )}

        {/* Interactive Protractor Needle & Click/Hover Overlay for Mollier */}
        {showProtractor && chartType === 'mollier' && (
          <g className="mollier-protractor-interactive">
            {/* Transparent clickable hit area matching the exact Mollier semi-circular protractor */}
            <path
              d="M 722.0 480.7 A 72 72 0 0 0 794.0 552.7 L 794.0 480.7 Z"
              fill="rgba(0,0,0,0.001)"
              className="cursor-pointer"
              style={{ pointerEvents: 'all' }}
              onMouseMove={(e) => {
                if (!svgRef.current) return;
                const { x: rawPx, y: rawPy } = getSvgCursorPoint(e);
                const dx = 794.0 - rawPx;
                const dy = rawPy - 480.7;
                const d = Math.hypot(dx, dy);
                if (d >= 8 && d <= 95 && dx >= -5 && dy >= -5) {
                  const gamma = Math.atan2(Math.max(0, dy), Math.max(0.0001, dx));
                  const calculatedSHR = getMollierSHRFromAngle(gamma, plotWidth, plotHeight, 60, 0.030);
                  const matchedTick = MOLLIER_SHR_VALUES.find((t) => Math.abs(t.shr - calculatedSHR) < 0.02);
                  const finalSHR = matchedTick ? matchedTick.shr : Number(calculatedSHR.toFixed(2));
                  setHoveredProtractorSHR(finalSHR);
                }
              }}
              onMouseLeave={() => setHoveredProtractorSHR(null)}
              onClick={(e) => {
                e.stopPropagation();
                if (hoveredProtractorSHR !== null) {
                  setSelectedSHR((prev) => (prev === hoveredProtractorSHR ? null : hoveredProtractorSHR));
                }
              }}
            />

            {/* Clickable Tick Targets on Mollier Protractor Rim */}
            {MOLLIER_SHR_VALUES.filter((t) => t.shr >= 0 && t.shr <= 1.0).map((t) => {
              const gamma = getMollierProtractorAngle(t.shr, plotWidth, plotHeight, 60, 0.030);
              const cosG = Math.cos(gamma);
              const sinG = Math.sin(gamma);
              const tx = 794.0 - 72.0 * cosG;
              const ty = 480.7 + 72.0 * sinG;
              const isTickHovered = hoveredProtractorSHR === t.shr;
              const isTickSelected = selectedSHR === t.shr;
              const isHigh = isTickHovered || isTickSelected;

              return (
                <g
                  key={`mollier-tick-hotspot-${t.shr}`}
                  className="cursor-pointer"
                  style={{ pointerEvents: 'all' }}
                  onMouseEnter={() => setHoveredProtractorSHR(t.shr)}
                  onMouseLeave={() => setHoveredProtractorSHR(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedSHR((prev) => (prev === t.shr ? null : t.shr));
                  }}
                >
                  <circle cx={tx} cy={ty} r="7" fill="rgba(0,0,0,0.001)" />
                  {isHigh && (
                    <circle
                      cx={tx}
                      cy={ty}
                      r={isTickSelected ? '4.5' : '3.5'}
                      fill="#F59E0B"
                      stroke="#FFFFFF"
                      strokeWidth="1.2"
                      className="pointer-events-none animate-pulse"
                    />
                  )}
                </g>
              );
            })}

            {/* Active / Hovered Angle Needle on the Mollier Protractor */}
            {activeSHR !== null && (() => {
              const shr = activeSHR;
              const gamma = getMollierProtractorAngle(shr, plotWidth, plotHeight, 60, 0.030);
              const rayEndX = 794.0 - 72.0 * Math.cos(gamma);
              const rayEndY = 480.7 + 72.0 * Math.sin(gamma);
              const deltaHDeltaW = shr < 1.0 ? (2.501 / (1 - shr)).toFixed(1) : '∞';

              return (
                <g className="mollier-protractor-needle pointer-events-none">
                  {/* Origin hub */}
                  <circle cx="794.0" cy="480.7" r="4.5" fill="#F59E0B" />
                  <circle cx="794.0" cy="480.7" r="8" fill="none" stroke="#F59E0B" strokeWidth="1.5" />
                  <line x1="786.0" y1="480.7" x2="802.0" y2="480.7" stroke="#F59E0B" strokeWidth="1" />
                  <line x1="794.0" y1="472.7" x2="794.0" y2="488.7" stroke="#F59E0B" strokeWidth="1" />

                  {/* Needle ray across the 180° protractor */}
                  <line
                    x1="794.0"
                    y1="480.7"
                    x2={rayEndX}
                    y2={rayEndY}
                    stroke="#F59E0B"
                    strokeWidth="2.5"
                  />

                  {/* Pointer bead on the 180° perimeter arc */}
                  <circle cx={rayEndX} cy={rayEndY} r="4.5" fill="#F59E0B" stroke="#FFFFFF" strokeWidth="1.5" />
                  <circle cx={rayEndX} cy={rayEndY} r="8" fill="none" stroke="#F59E0B" strokeWidth="1" strokeDasharray="2,2" />

                  {/* Comprehensive FCS / Δh/Δw Value Tag */}
                  <g transform={`translate(${Math.max(680, rayEndX - 35)}, ${Math.min(560, rayEndY + 18)})`}>
                    <rect
                      x="-48"
                      y="-12"
                      width="96"
                      height="24"
                      rx="4"
                      fill={themeStyles.isDark ? 'rgba(15,23,42,0.96)' : 'rgba(255,255,255,0.96)'}
                      stroke="#F59E0B"
                      strokeWidth="1.2"
                      filter="drop-shadow(0 2px 5px rgba(0,0,0,0.5))"
                    />
                    <text
                      x="0"
                      y="-1"
                      textAnchor="middle"
                      fill="#F59E0B"
                      fontSize="9"
                      fontWeight="bold"
                      fontFamily="monospace"
                    >
                      FCS {shr.toFixed(2)}
                    </text>
                    <text
                      x="0"
                      y="9"
                      textAnchor="middle"
                      fill={themeStyles.isDark ? '#94A3B8' : '#475569'}
                      fontSize="7"
                      fontFamily="monospace"
                    >
                      Δh/Δw = {deltaHDeltaW} kJ/g
                    </text>
                  </g>
                </g>
              );
            })()}
          </g>
        )}

        {/* 2. Interactive Diagram Contents (Scaled & Panned strictly inside plot area) */}
        <g clipPath="url(#chart-plot-clip)">
          {/* Comfort Zones: ASHRAE 55-2020 */}
          {layers.comfortSummer && (() => {
            const [cx, cy] = coordToPixel(25.5, 0.007);
            return (
              <g className="comfort-summer-layer pointer-events-none">
                <polygon
                  points={chartCurves.summerComfortPoly}
                  fill="rgba(16, 185, 129, 0.16)"
                  stroke="#10B981"
                  strokeWidth="1.8"
                  strokeDasharray="5,3"
                />
                <text
                  x={cx}
                  y={cy}
                  textAnchor="middle"
                  fill="#10B981"
                  fontSize="9.5"
                  fontWeight="bold"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                  opacity="0.95"
                  filter="drop-shadow(0 1px 3px rgba(0,0,0,0.85))"
                >
                  ASHRAE 55 Verano (0.5 clo · W ≤ 12 g/kg)
                </text>
              </g>
            );
          })()}

          {layers.comfortWinter && (() => {
            const [cx, cy] = coordToPixel(22.0, 0.007);
            return (
              <g className="comfort-winter-layer pointer-events-none">
                <polygon
                  points={chartCurves.winterComfortPoly}
                  fill="rgba(245, 158, 11, 0.16)"
                  stroke="#F59E0B"
                  strokeWidth="1.8"
                  strokeDasharray="5,3"
                />
                <text
                  x={cx}
                  y={cy}
                  textAnchor="middle"
                  fill="#F59E0B"
                  fontSize="9.5"
                  fontWeight="bold"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                  opacity="0.95"
                  filter="drop-shadow(0 1px 3px rgba(0,0,0,0.85))"
                >
                  ASHRAE 55 Invierno (1.0 clo · W ≤ 12 g/kg)
                </text>
              </g>
            );
          })()}

          {/* Comfort Zones: Marco Europeo UNE-EN ISO 7730 & UNE-EN 16798-1 */}
          {layers.comfortEnCat3 && (
            <polygon
              points={chartCurves.enCat3Poly}
              fill="rgba(99, 102, 241, 0.12)"
              stroke="#6366F1"
              strokeWidth="1.2"
              strokeDasharray="3,3"
            />
          )}

          {layers.comfortEnCat2 && (
            <polygon
              points={chartCurves.enCat2Poly}
              fill="rgba(6, 182, 212, 0.18)"
              stroke="#06B6D4"
              strokeWidth="2"
              strokeDasharray="4,2"
            />
          )}

          {layers.comfortEnCat1 && (
            <polygon
              points={chartCurves.enCat1Poly}
              fill="rgba(168, 85, 247, 0.2)"
              stroke="#A855F7"
              strokeWidth="1.6"
            />
          )}

          {/* Punto Foco de Referencia Canónico (24°C, 50% HR / Confort ASHRAE Benchmark) */}
          {layers.focalPointRef && (() => {
            const tFoco = 24.0;
            const rhFoco = 50.0;
            const wFoco = getWFromTdbRh(tFoco, rhFoco, pressure);
            const [fx, fy] = coordToPixel(tFoco, wFoco);
            const isExisting = points.some(
              (p) => Math.abs(p.tdb - 24.0) < 0.25 && Math.abs(p.rh - 50.0) < 1.0
            );

            return (
              <g
                key="canonical-focal-point"
                className="focal-point-layer cursor-pointer group"
                onClick={() => {
                  if (!isExisting) {
                    onAddPointAtCoordinates(tFoco, wFoco);
                  }
                }}
              >
                {/* Crosshairs */}
                <line
                  x1={fx - 18}
                  y1={fy}
                  x2={fx + 18}
                  y2={fy}
                  stroke="#F59E0B"
                  strokeWidth="1.6"
                  strokeDasharray="2,2"
                />
                <line
                  x1={fx}
                  y1={fy - 18}
                  x2={fx}
                  y2={fy + 18}
                  stroke="#F59E0B"
                  strokeWidth="1.6"
                  strokeDasharray="2,2"
                />

                {/* Concentric circles */}
                <circle
                  cx={fx}
                  cy={fy}
                  r="12"
                  fill="rgba(245, 158, 11, 0.15)"
                  stroke="#F59E0B"
                  strokeWidth="1.6"
                  strokeDasharray="4,2"
                />
                <circle
                  cx={fx}
                  cy={fy}
                  r="5"
                  fill="#F59E0B"
                  stroke="#FFFFFF"
                  strokeWidth="1.5"
                />
                <circle cx={fx} cy={fy} r="1.5" fill="#000000" />

                {/* Badge Label */}
                <g transform={`translate(${fx + 14}, ${fy - 14})`}>
                  <rect
                    x="-4"
                    y="-12"
                    width="190"
                    height="26"
                    rx="5"
                    fill="rgba(15, 23, 42, 0.94)"
                    stroke="#F59E0B"
                    strokeWidth="1.4"
                    filter="drop-shadow(0 2px 6px rgba(0,0,0,0.8))"
                  />
                  <text
                    x="5"
                    y="-1"
                    fill="#FBBF24"
                    fontSize="9"
                    fontWeight="bold"
                    fontFamily="Plus Jakarta Sans, sans-serif"
                  >
                    🎯 Punto Foco (24.0°C, 50% HR)
                  </text>
                  <text
                    x="5"
                    y="10"
                    fill="#94A3B8"
                    fontSize="7.5"
                    fontFamily="Fira Code, monospace"
                  >
                    {isExisting ? '✓ Presente en Puntos del Proyecto' : '+ Clic para añadir a Puntos'}
                  </text>
                </g>
              </g>
            );
          })()}

          {/* OTS Psychrochart Feature A: Multi-Scenario Condition Overlays */}
          {overlayConditions.map((cond) => {
            if (!cond.isOverlayVisible) return null;
            return (
              <g key={`overlay-${cond.id}`} className="overlay-condition-group" opacity={0.72}>
                {cond.processes.map((proc) => {
                  const ptFrom = cond.points.find((p) => p.id === proc.fromPointId);
                  const ptTo = cond.points.find((p) => p.id === proc.toPointId);
                  if (!ptFrom || !ptTo) return null;
                  const [x1, y1] = coordToPixel(ptFrom.tdb, ptFrom.w);
                  const [x2, y2] = coordToPixel(ptTo.tdb, ptTo.w);
                  const midX = (x1 + x2) / 2;
                  const midY = (y1 + y2) / 2;
                  return (
                    <g key={`overlay-proc-${proc.id}`}>
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={cond.color}
                        strokeWidth="2.2"
                        strokeDasharray="4,4"
                      />
                      <rect
                        x={midX - 32}
                        y={midY - 8}
                        width={64}
                        height={16}
                        rx="3"
                        fill={themeStyles.plotBg}
                        stroke={cond.color}
                        strokeWidth="1"
                        opacity="0.92"
                      />
                      <text
                        x={midX}
                        y={midY + 3.5}
                        textAnchor="middle"
                        fill={cond.color}
                        fontSize="8"
                        fontWeight="700"
                        fontFamily="Plus Jakarta Sans, sans-serif"
                      >
                        {cond.name.slice(0, 12)}
                      </text>
                    </g>
                  );
                })}
                {cond.points.map((pt) => {
                  const [px, py] = coordToPixel(pt.tdb, pt.w);
                  return (
                    <g key={`overlay-pt-${pt.id}`} transform={`translate(${px}, ${py})`}>
                      <circle r="6" fill="none" stroke={cond.color} strokeWidth="1.8" strokeDasharray="3,2" />
                      <circle r="2.5" fill={cond.color} />
                      <text
                        x="8"
                        y="3"
                        fill={cond.color}
                        fontSize="8"
                        fontWeight="700"
                        fontFamily="monospace"
                      >
                        {pt.name.split('.')[0] || pt.name}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          })}

          {layers.processes && (
            <g className="processes-layer">
              {(() => {
                const renderedProcIds = new Set<string>();
                return processes.map((proc, procIdx) => {
                  if (!proc || !proc.id || renderedProcIds.has(proc.id)) return null;
                  renderedProcIds.add(proc.id);
                  const isIsolated = isProcessIsolated(proc);
                  if (hasActiveIsolation && !isIsolated && !dimOtherProcesses) {
                    return null;
                  }

                  const ptFrom = points.find((p) => p.id === proc.fromPointId);
                  const ptTo = points.find((p) => p.id === proc.toPointId);
                  if (!ptFrom || !ptTo) return null;

                  const [x1, y1] = coordToPixel(ptFrom.tdb, ptFrom.w);
                  const [x2, y2] = coordToPixel(ptTo.tdb, ptTo.w);

                  const procColor = proc.color || (themeStyles.isDark ? '#38BDF8' : '#0284C7');
                  const placedBadge = labelLayout.placedProcessLabels.find((l) => l.processId === proc.id);
                  const lineOpacity = hasActiveIsolation && !isIsolated ? 0.12 : 1;
                  const lineWidth = isIsolated && hasActiveIsolation ? '5' : '3.5';

                  return (
                    <g
                      key={`proc-${proc.id}-${procIdx}`}
                      opacity={lineOpacity}
                    className="cursor-pointer group"
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setContextMenu({
                        type: 'process',
                        clientX: e.clientX,
                        clientY: e.clientY,
                        processId: proc.id,
                      });
                    }}
                  >
                    {/* Process Line & Resulting Point Presentation */}
                    {(() => {
                      const isMixing = proc.type === 'mixing' || proc.type === 'mixed_air' || Boolean(proc.secondaryFromPointId);
                      const ptSec = proc.secondaryFromPointId ? points.find((p) => p.id === proc.secondaryFromPointId) : null;

                      if (isMixing && ptSec) {
                        const [xs, ys] = coordToPixel(ptSec.tdb, ptSec.w);
                        return (
                          <g key={`mixing-flow-${proc.id}`}>
                            {/* Hit-areas for both streams */}
                            <line x1={x1} y1={y1} x2={xs} y2={ys} stroke="transparent" strokeWidth="20" />

                            {/* 1. LÍNEA MAESTRA QUE UNE DIRECTAMENTE P1 CON P2 */}
                            <line
                              x1={x1}
                              y1={y1}
                              x2={xs}
                              y2={ys}
                              stroke={procColor}
                              strokeWidth={lineWidth}
                              strokeDasharray="6,4"
                              opacity={0.75}
                            />

                            {/* 2. Vector Corriente 1 hacia el punto de mezcla Pm sobre la recta */}
                            <line
                              x1={x1}
                              y1={y1}
                              x2={x2}
                              y2={y2}
                              stroke={procColor}
                              strokeWidth={lineWidth}
                              markerEnd="url(#process-arrow-amber)"
                              filter={isIsolated && hasActiveIsolation ? 'drop-shadow(0 0 6px rgba(56,189,248,0.8))' : undefined}
                            />

                            {/* 3. Vector Corriente 2 hacia el punto de mezcla Pm sobre la recta */}
                            <line
                              x1={xs}
                              y1={ys}
                              x2={x2}
                              y2={y2}
                              stroke={procColor}
                              strokeWidth={lineWidth}
                              markerEnd="url(#process-arrow-amber)"
                              filter={isIsolated && hasActiveIsolation ? 'drop-shadow(0 0 6px rgba(56,189,248,0.8))' : undefined}
                            />

                            {/* 4. Marcador y Halo del Punto de Mezcla Pm sobre la recta que une ambos puntos */}
                            <circle
                              cx={x2}
                              cy={y2}
                              r="13"
                              fill="none"
                              stroke="#F59E0B"
                              strokeWidth="2.2"
                              strokeDasharray="4,2"
                              className="animate-pulse"
                            />
                            <circle
                              cx={x2}
                              cy={y2}
                              r="6"
                              fill="#F59E0B"
                              stroke="#FFFFFF"
                              strokeWidth="2"
                            />
                            <circle cx={x2} cy={y2} r="2" fill="#000000" />
                          </g>
                        );
                      }

                      return (
                        <g key={`standard-flow-${proc.id}`}>
                          {/* Wide Invisible Hit-Area for effortless clicking and right-clicking */}
                          <line
                            x1={x1}
                            y1={y1}
                            x2={x2}
                            y2={y2}
                            stroke="transparent"
                            strokeWidth="18"
                          />

                          {/* Process Line */}
                          <line
                            x1={x1}
                            y1={y1}
                            x2={x2}
                            y2={y2}
                            stroke={procColor}
                            strokeWidth={lineWidth}
                            strokeDasharray={proc.type === 'zone_load' ? '6,3' : undefined}
                            markerEnd={proc.type === 'mixing' || proc.type === 'mixed_air' ? 'url(#process-arrow-amber)' : 'url(#process-arrow)'}
                            filter={isIsolated && hasActiveIsolation ? 'drop-shadow(0 0 6px rgba(56,189,248,0.8))' : undefined}
                          />

                          {/* Marcador y Halo Destacado en el Punto Resultado P2 */}
                          <circle
                            cx={x2}
                            cy={y2}
                            r="11"
                            fill="none"
                            stroke={procColor}
                            strokeWidth="1.8"
                            strokeDasharray="3,2"
                            className="animate-pulse"
                            opacity={0.85}
                          />
                          <circle
                            cx={x2}
                            cy={y2}
                            r="4.5"
                            fill={procColor}
                            stroke="#FFFFFF"
                            strokeWidth="1.2"
                          />
                        </g>
                      );
                    })()}

                    {/* OTS Feature C: Apparatus Dew Point (ADP) Projection line and Saturation Marker */}
                    {proc.adp !== undefined && proc.adp > -25 && (
                      (() => {
                        const wAdp = getSaturationHumidityRatio(proc.adp, pressure);
                        const [xAdp, yAdp] = coordToPixel(proc.adp, wAdp);
                        return (
                          <g key={`adp-proj-${proc.id}`} opacity={lineOpacity * 0.85}>
                            {/* Dashed projection line from exit point to ADP on saturation curve */}
                            <line
                              x1={x2}
                              y1={y2}
                              x2={xAdp}
                              y2={yAdp}
                              stroke={proc.isFrostRisk ? '#06B6D4' : '#0284C7'}
                              strokeWidth="1.5"
                              strokeDasharray="3,3"
                            />
                            {/* ADP Saturation Point Marker */}
                            <circle
                              cx={xAdp}
                              cy={yAdp}
                              r="3.5"
                              fill={proc.isFrostRisk ? '#06B6D4' : '#0284C7'}
                              stroke={themeStyles.plotBg}
                              strokeWidth="1.5"
                            />
                            {/* ADP Badge */}
                            <g transform={`translate(${xAdp - 24}, ${yAdp - 14})`}>
                              <rect
                                width="48"
                                height="12"
                                rx="2"
                                fill={themeStyles.plotBg}
                                stroke={proc.isFrostRisk ? '#06B6D4' : '#0284C7'}
                                strokeWidth="0.8"
                                opacity="0.9"
                              />
                              <text
                                x="24"
                                y="8.5"
                                textAnchor="middle"
                                fill={proc.isFrostRisk ? '#06B6D4' : '#0284C7'}
                                fontSize="7.5"
                                fontWeight="700"
                                fontFamily="monospace"
                              >
                                {proc.isFrostRisk ? `❄ ${proc.adp.toFixed(1)}°` : `ADP ${proc.adp.toFixed(1)}°`}
                              </text>
                            </g>
                          </g>
                        );
                      })()
                    )}

                    {/* Anti-collision Leader Line (if badge is offset from line) */}
                    {placedBadge && placedBadge.hasLeader && (
                      <line
                        x1={placedBadge.leaderStartX}
                        y1={placedBadge.leaderStartY}
                        x2={placedBadge.leaderEndX}
                        y2={placedBadge.leaderEndY}
                        stroke={procColor}
                        strokeWidth="1"
                        strokeDasharray="2,2"
                        opacity="0.65"
                      />
                    )}

                    {/* Anti-Collision Process Power Badge (Never overlaps lines or points) */}
                    {placedBadge && (
                      <g
                        transform={`translate(${placedBadge.cx}, ${placedBadge.cy})`}
                        className="cursor-pointer transition-transform hover:scale-105"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (onSetIsolatedProcessInfo) {
                            if (isIsolated) {
                              onSetIsolatedProcessInfo(null);
                            } else {
                              onSetIsolatedProcessInfo({
                                processId: proc.id,
                                moduleName: proc.name,
                                moduleType: proc.type,
                                isPassive: false,
                                entryPoint: ptFrom,
                                exitPoint: ptTo,
                                process: proc,
                                onClearIsolation: () => onSetIsolatedProcessInfo(null),
                              });
                            }
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setContextMenu({
                            type: 'process',
                            clientX: e.clientX,
                            clientY: e.clientY,
                            processId: proc.id,
                          });
                        }}
                      >
                        <rect
                          x={-placedBadge.width / 2}
                          y={-placedBadge.height / 2}
                          width={placedBadge.width}
                          height={placedBadge.height}
                          rx="4"
                          fill={themeStyles.plotBg}
                          stroke={procColor}
                          strokeWidth="1.2"
                          opacity="0.96"
                          filter={themeStyles.isDark ? 'drop-shadow(0 2px 4px rgba(0,0,0,0.6))' : 'drop-shadow(0 1px 3px rgba(0,0,0,0.15))'}
                        />
                        <text
                          x="0"
                          y="2.5"
                          textAnchor="middle"
                          fill={themeStyles.axisText}
                          fontSize="9"
                          fontWeight="700"
                          fontFamily="Plus Jakarta Sans, sans-serif"
                        >
                          {proc.isFrostRisk ? `❄ ${proc.qTotal.toFixed(1)} kW` : `${proc.qTotal.toFixed(1)} kW`}
                        </text>
                        {proc.isFrostRisk && (
                          <circle
                            cx={placedBadge.width / 2 - 4}
                            cy={-placedBadge.height / 2 + 4}
                            r="3"
                            fill="#F43F5E"
                          />
                        )}
                      </g>
                    )}
                  </g>
                );
              });
              })()}
            </g>
          )}

          {/* Isolated Process Sensible / Latent Decomposition Triangle */}
          {isolatedProcessInfo && !isolatedProcessInfo.isPassive && (() => {
            const entry = isolatedProcessInfo.entryPoint;
            const exit = isolatedProcessInfo.exitPoint;
            const [p1x, p1y] = coordToPixel(entry.tdb, entry.w);
            const [p2x, p2y] = coordToPixel(exit.tdb, exit.w);
            const [pInterX, pInterY] = coordToPixel(exit.tdb, entry.w);

            const deltaT = exit.tdb - entry.tdb;
            const deltaW = (exit.w - entry.w) * 1000;

            const isSignificantDeltaW = Math.abs(deltaW) > 0.05;
            const isSignificantDeltaT = Math.abs(deltaT) > 0.1;

            return (
              <g className="isolated-decomposition-triangle pointer-events-none">
                {/* Sensible component horizontal leg */}
                {isSignificantDeltaT && (
                  <g>
                    <line
                      x1={p1x}
                      y1={p1y}
                      x2={pInterX}
                      y2={pInterY}
                      stroke={deltaT < 0 ? '#38BDF8' : '#F97316'}
                      strokeWidth="2"
                      strokeDasharray="4,3"
                      opacity="0.9"
                    />
                    <rect
                      x={(p1x + pInterX) / 2 - 45}
                      y={p1y - 18}
                      width="90"
                      height="15"
                      rx="3"
                      fill={themeStyles.plotBg}
                      stroke={deltaT < 0 ? '#38BDF8' : '#F97316'}
                      strokeWidth="1"
                      opacity="0.92"
                    />
                    <text
                      x={(p1x + pInterX) / 2}
                      y={p1y - 7}
                      textAnchor="middle"
                      fill={deltaT < 0 ? '#38BDF8' : '#F97316'}
                      fontSize="9"
                      fontWeight="bold"
                      fontFamily="JetBrains Mono"
                    >
                      ΔT: {deltaT > 0 ? '+' : ''}{deltaT.toFixed(1)}°C (Sensible)
                    </text>
                  </g>
                )}

                {/* Latent component vertical leg */}
                {isSignificantDeltaW && (
                  <g>
                    <line
                      x1={pInterX}
                      y1={pInterY}
                      x2={p2x}
                      y2={p2y}
                      stroke="#10B981"
                      strokeWidth="2"
                      strokeDasharray="4,3"
                      opacity="0.9"
                    />
                    <rect
                      x={pInterX + 6}
                      y={(pInterY + p2y) / 2 - 8}
                      width="106"
                      height="15"
                      rx="3"
                      fill={themeStyles.plotBg}
                      stroke="#10B981"
                      strokeWidth="1"
                      opacity="0.92"
                    />
                    <text
                      x={pInterX + 59}
                      y={(pInterY + p2y) / 2 + 3}
                      textAnchor="middle"
                      fill="#10B981"
                      fontSize="9"
                      fontWeight="bold"
                      fontFamily="JetBrains Mono"
                    >
                      Δw: {deltaW > 0 ? '+' : ''}{deltaW.toFixed(2)} g/kg (Latente)
                    </text>
                  </g>
                )}

                {/* Corner indicator circle */}
                {isSignificantDeltaW && isSignificantDeltaT && (
                  <circle cx={pInterX} cy={pInterY} r="3" fill="#F59E0B" />
                )}
              </g>
            );
          })()}

          {/* Passive Module Isenthalpic Indicator (Prefilter, damper, silencer) */}
          {isolatedProcessInfo && isolatedProcessInfo.isPassive && (() => {
            const entry = isolatedProcessInfo.entryPoint;
            const [px, py] = coordToPixel(entry.tdb, entry.w);
            const cardW = 210;
            const cardH = 38;
            const cardX = px + 16 + cardW > viewBoxWidth - margin.right ? -cardW - 16 : 16;
            const cardY = py - 40 < margin.top ? 12 : -40;

            return (
              <g className="isolated-passive-indicator pointer-events-none" transform={`translate(${px}, ${py})`}>
                <circle
                  r="18"
                  fill="none"
                  stroke="#F59E0B"
                  strokeWidth="2"
                  strokeDasharray="4,3"
                  className="animate-pulse"
                />
                <circle r="11" fill="#F59E0B" fillOpacity="0.15" stroke="#F59E0B" strokeWidth="1.5" />
                <circle r="3" fill="#F59E0B" />

                {/* Informative Callout Card */}
                <g transform={`translate(${cardX}, ${cardY})`}>
                  <rect
                    x="0"
                    y="0"
                    width={cardW}
                    height={cardH}
                    rx="5"
                    fill={themeStyles.plotBg}
                    stroke="#F59E0B"
                    strokeWidth="1.2"
                    opacity="0.95"
                    filter={themeStyles.isDark ? 'drop-shadow(0 2px 6px rgba(0,0,0,0.6))' : 'drop-shadow(0 1px 3px rgba(0,0,0,0.2))'}
                  />
                  <text
                    x="8"
                    y="15"
                    fill="#F59E0B"
                    fontSize="9.5"
                    fontWeight="bold"
                    fontFamily="Plus Jakarta Sans, sans-serif"
                  >
                    {isolatedProcessInfo.moduleName} (Isentálpico)
                  </text>
                  <text
                    x="8"
                    y="28"
                    fill={themeStyles.axisText}
                    fontSize="8.5"
                    fontFamily="JetBrains Mono"
                  >
                    ΔT = 0 °C · Δw = 0 g/kg · ΔP = {isolatedProcessInfo.pressureDropPa ?? 0} Pa
                  </text>
                </g>
              </g>
            );
          })()}

          {/* Teaching Overlays: Projections to axes, Interactive Value Badges and Mixture Lever Ruler */}
          {(teachingGuidePointId || selectedPointId) && (() => {
            const targetId = teachingGuidePointId || selectedPointId;
            const guidePt = points.find((p) => p.id === targetId);
            if (!guidePt || guidePt.hidden) return null;

            // Value tags (etiquetas de valores) over the diagram according to labelMode (none, basic, all)
            const showValueBadges = !guidePt.hidden && layers.pointLabels && labelMode !== 'none';
            const showTdbWBadges = showValueBadges && (labelMode === 'basic' || labelMode === 'all');
            const showOtherBadges = showValueBadges && labelMode === 'all';
            const showOtherProjections = labelMode === 'all';

            const [px, py] = coordToPixel(guidePt.tdb, guidePt.w);
            const bottomY = margin.top + plotHeight;
            const rightX = margin.left + plotWidth;
            const leftX = margin.left;

            const isCarrier = chartType === 'carrier';
            const tdp = guidePt.tdp;
            const twb = guidePt.twb;

            // Dew point on saturation curve (must lie 100% on the drawn Línea de Rocío)
            const [pDewX, pDewY] = isCarrier
              ? getCarrierDewPointOnSaturation(guidePt.w)
              : getMollierDewPointOnSaturation(guidePt.w);

            // Wet bulb point on saturation curve (must lie 100% on the drawn Línea de Rocío)
            const [pWbX, pWbY] = isCarrier
              ? getCarrierWetBulbPointOnSaturation(twb)
              : getMollierWetBulbPointOnSaturation(twb);

            // Dry bulb bottom axis point (following slanted dry-bulb isotherm in Carrier)
            const [bottomTdbX] = isCarrier
              ? coordToPixelCarrier(guidePt.tdb, 0)
              : [px, bottomY];

            // Dew point bottom axis point (following dry-bulb isotherm from the saturation point)
            const [bottomTdpX] = isCarrier
              ? coordToPixelCarrier(tdp, 0)
              : [pDewX, bottomY];

            // Wet bulb bottom axis point (following dry-bulb isotherm from the saturation point)
            const [bottomTwbX] = isCarrier
              ? coordToPixelCarrier(twb, 0)
              : [pWbX, bottomY];

            // Enthalpy point on outer scale:
            const [pHScaleX, pHScaleY] = isCarrier
              ? getCarrierEnthalpyScalePoint(guidePt.h)
              : [leftX + 25, margin.top + 35];

            // Relative humidity curve highlight arc points around (px, py):
            const rhT1 = Math.max(bounds.tdbMin, guidePt.tdb - 4);
            const rhT2 = Math.min(bounds.tdbMax, guidePt.tdb + 4);
            const rhW1 = getWFromTdbRh(rhT1, guidePt.rh, pressure);
            const rhW2 = getWFromTdbRh(rhT2, guidePt.rh, pressure);
            const [rhP1x, rhP1y] = coordToPixel(rhT1, rhW1);
            const [rhP2x, rhP2y] = coordToPixel(rhT2, rhW2);

            // Specific volume guideline endpoints:
            const vDx = 28;
            const vDy = isCarrier ? 76 : -76;

            const getParamOpacity = (param: string) => {
              if (!teachingGuideParam) return 1;
              return teachingGuideParam === param ? 1 : 0.2;
            };

            const badgeTdbX = isCarrier
              ? Math.max(margin.left + 2, Math.min(rightX - 124, bottomTdbX - 60))
              : leftX + 4;
            const badgeTdbY = isCarrier
              ? bottomY - 26
              : Math.max(margin.top + 4, Math.min(bottomY - 26, py - 13));

            const badgeWX = isCarrier
              ? rightX - 126
              : Math.max(margin.left + 2, Math.min(rightX - 124, px - 60));
            const badgeWY = isCarrier
              ? Math.max(margin.top + 4, Math.min(bottomY - 26, py - 13))
              : bottomY - 26;

            const badgeTdpX = Math.max(margin.left + 4, Math.min(rightX - 130, pDewX - 126));
            const badgeTdpY = Math.max(margin.top + 4, Math.min(bottomY - 26, pDewY - 26));
            const badgeTdpBottomX = Math.max(margin.left + 2, Math.min(rightX - 124, bottomTdpX - 60));

            const badgeTwbX = Math.max(margin.left + 4, Math.min(rightX - 130, pWbX - 126));
            const badgeTwbY = Math.max(margin.top + 4, Math.min(bottomY - 26, pWbY - 26));
            const badgeTwbBottomX = Math.max(margin.left + 2, Math.min(rightX - 124, bottomTwbX - 60));

            const badgeHX = Math.max(margin.left + 4, Math.min(rightX - 126, pHScaleX - 60));
            const badgeHY = Math.max(margin.top + 4, Math.min(bottomY - 26, pHScaleY - 26));

            const badgeRhX = Math.max(margin.left + 10, Math.min(rightX - 120, px + 22));
            const badgeRhY = Math.max(margin.top + 10, Math.min(bottomY - 30, py - 20));

            const badgeVX = Math.max(margin.left + 10, Math.min(rightX - 120, px + vDx - 44));
            const badgeVY = Math.max(margin.top + 10, Math.min(bottomY - 26, py + vDy + 6));

            return (
              <g className="teaching-projections-layer">
                {/* 1. Dry Bulb Projection */}
                <g className="proyeccion-tbs" opacity={getParamOpacity('tdb')}>
                  {isCarrier ? (
                    <g>
                      <line
                        x1={px}
                        y1={py}
                        x2={bottomTdbX}
                        y2={bottomY}
                        stroke="#F59E0B"
                        strokeWidth="2"
                        strokeDasharray="4,3"
                        className="pointer-events-none"
                      />
                      {showTdbWBadges && (
                        <DiagramParamBadge
                          param="tdb"
                          label="Tbs"
                          point={guidePt}
                          displayValue={units === 'IP' ? `${UnitConvert.cToF(guidePt.tdb).toFixed(1)} °F` : `${guidePt.tdb.toFixed(1)} °C`}
                          currentNumeric={units === 'IP' ? +UnitConvert.cToF(guidePt.tdb).toFixed(1) : +guidePt.tdb.toFixed(1)}
                          step={0.1}
                          unit={units === 'IP' ? '°F' : '°C'}
                          color="#F59E0B"
                          x={badgeTdbX}
                          y={badgeTdbY}
                          isFixed={guidePt.fixedParams?.includes('tdb') ?? false}
                          isEditing={chartEditingParam?.pointId === guidePt.id && chartEditingParam?.param === 'tdb'}
                          editVal={chartEditVal}
                          onToggleFix={() => handleTogglePointFixParam(guidePt.id, 'tdb')}
                          onStartEdit={() => handleStartChartEdit(guidePt.id, 'tdb', units === 'IP' ? +UnitConvert.cToF(guidePt.tdb).toFixed(1) : +guidePt.tdb.toFixed(1))}
                          onCommit={(valStr) => handleCommitChartEdit(guidePt.id, 'tdb', valStr)}
                          onCancel={handleCancelChartEdit}
                          onStep={handleStepChartEdit}
                          onChangeEditVal={setChartEditVal}
                        />
                      )}
                    </g>
                  ) : (
                    <g>
                      <line
                        x1={px}
                        y1={py}
                        x2={leftX}
                        y2={py}
                        stroke="#F59E0B"
                        strokeWidth="2"
                        strokeDasharray="4,3"
                        className="pointer-events-none"
                      />
                      {showTdbWBadges && (
                        <DiagramParamBadge
                          param="tdb"
                          label="Tbs"
                          point={guidePt}
                          displayValue={units === 'IP' ? `${UnitConvert.cToF(guidePt.tdb).toFixed(1)} °F` : `${guidePt.tdb.toFixed(1)} °C`}
                          currentNumeric={units === 'IP' ? +UnitConvert.cToF(guidePt.tdb).toFixed(1) : +guidePt.tdb.toFixed(1)}
                          step={0.1}
                          unit={units === 'IP' ? '°F' : '°C'}
                          color="#F59E0B"
                          x={badgeTdbX}
                          y={badgeTdbY}
                          isFixed={guidePt.fixedParams?.includes('tdb') ?? false}
                          isEditing={chartEditingParam?.pointId === guidePt.id && chartEditingParam?.param === 'tdb'}
                          editVal={chartEditVal}
                          onToggleFix={() => handleTogglePointFixParam(guidePt.id, 'tdb')}
                          onStartEdit={() => handleStartChartEdit(guidePt.id, 'tdb', units === 'IP' ? +UnitConvert.cToF(guidePt.tdb).toFixed(1) : +guidePt.tdb.toFixed(1))}
                          onCommit={(valStr) => handleCommitChartEdit(guidePt.id, 'tdb', valStr)}
                          onCancel={handleCancelChartEdit}
                          onStep={handleStepChartEdit}
                          onChangeEditVal={setChartEditVal}
                        />
                      )}
                    </g>
                  )}
                </g>

                {/* 2. Humidity Ratio Projection */}
                <g className="proyeccion-w" opacity={getParamOpacity('w')}>
                  {isCarrier ? (
                    <g>
                      <line
                        x1={px}
                        y1={py}
                        x2={rightX}
                        y2={py}
                        stroke="#38BDF8"
                        strokeWidth="2"
                        strokeDasharray="4,3"
                        className="pointer-events-none"
                      />
                      {showTdbWBadges && (
                        <DiagramParamBadge
                          param="w"
                          label="w"
                          point={guidePt}
                          displayValue={units === 'IP' ? `${(guidePt.w * 7000).toFixed(1)} gr/lb` : `${(guidePt.w * 1000).toFixed(2)} g/kg`}
                          currentNumeric={units === 'IP' ? +(guidePt.w * 7000).toFixed(1) : +(guidePt.w * 1000).toFixed(2)}
                          step={0.1}
                          unit={units === 'IP' ? 'gr/lb' : 'g/kg'}
                          color="#38BDF8"
                          x={badgeWX}
                          y={badgeWY}
                          isFixed={guidePt.fixedParams?.includes('w') ?? false}
                          isEditing={chartEditingParam?.pointId === guidePt.id && chartEditingParam?.param === 'w'}
                          editVal={chartEditVal}
                          onToggleFix={() => handleTogglePointFixParam(guidePt.id, 'w')}
                          onStartEdit={() => handleStartChartEdit(guidePt.id, 'w', units === 'IP' ? +(guidePt.w * 7000).toFixed(1) : +(guidePt.w * 1000).toFixed(2))}
                          onCommit={(valStr) => handleCommitChartEdit(guidePt.id, 'w', valStr)}
                          onCancel={handleCancelChartEdit}
                          onStep={handleStepChartEdit}
                          onChangeEditVal={setChartEditVal}
                        />
                      )}
                    </g>
                  ) : (
                    <g>
                      <line
                        x1={px}
                        y1={py}
                        x2={px}
                        y2={bottomY}
                        stroke="#38BDF8"
                        strokeWidth="2"
                        strokeDasharray="4,3"
                        className="pointer-events-none"
                      />
                      {showTdbWBadges && (
                        <DiagramParamBadge
                          param="w"
                          label="x"
                          point={guidePt}
                          displayValue={units === 'IP' ? `${(guidePt.w * 7000).toFixed(1)} gr/lb` : `${(guidePt.w * 1000).toFixed(2)} g/kg`}
                          currentNumeric={units === 'IP' ? +(guidePt.w * 7000).toFixed(1) : +(guidePt.w * 1000).toFixed(2)}
                          step={0.1}
                          unit={units === 'IP' ? 'gr/lb' : 'g/kg'}
                          color="#38BDF8"
                          x={badgeWX}
                          y={badgeWY}
                          isFixed={guidePt.fixedParams?.includes('w') ?? false}
                          isEditing={chartEditingParam?.pointId === guidePt.id && chartEditingParam?.param === 'w'}
                          editVal={chartEditVal}
                          onToggleFix={() => handleTogglePointFixParam(guidePt.id, 'w')}
                          onStartEdit={() => handleStartChartEdit(guidePt.id, 'w', units === 'IP' ? +(guidePt.w * 7000).toFixed(1) : +(guidePt.w * 1000).toFixed(2))}
                          onCommit={(valStr) => handleCommitChartEdit(guidePt.id, 'w', valStr)}
                          onCancel={handleCancelChartEdit}
                          onStep={handleStepChartEdit}
                          onChangeEditVal={setChartEditVal}
                        />
                      )}
                    </g>
                  )}
                </g>

                {/* 3 to 7. Other Projections (Rocío, Húmedo, Entalpía, HR, Volumen) - Shown in Estado 3: Todas */}
                {showOtherProjections && (
                  <>
                    {/* 3. Dew Point Projection (Horizontal to Línea de Rocío) */}
                    <g className="proyeccion-tpr-linea-de-rocio" opacity={getParamOpacity('tdp')}>
                      <line
                        x1={px}
                        y1={py}
                        x2={pDewX}
                        y2={pDewY}
                        stroke="#10B981"
                        strokeWidth="2.5"
                        strokeDasharray="4,3"
                        className="pointer-events-none"
                      />
                      {/* Drop-line from Línea de Rocío to bottom axis */}
                      <line
                        x1={pDewX}
                        y1={pDewY}
                        x2={bottomTdpX}
                        y2={bottomY}
                        stroke="#10B981"
                        strokeWidth="1.5"
                        strokeDasharray="3,3"
                        opacity="0.85"
                        className="pointer-events-none"
                      />
                      {/* Target ring planted directly ON the Línea de Rocío */}
                      <circle cx={pDewX} cy={pDewY} r="7.5" fill="#10B981" stroke="#FFFFFF" strokeWidth="2" filter="drop-shadow(0 0 6px #10B981)" className="pointer-events-none" />
                      <circle cx={pDewX} cy={pDewY} r="3" fill="#0a0a0c" className="pointer-events-none" />
                      
                      {/* Badge directly beside the Línea de Rocío */}
                      {showOtherBadges && (
                        <DiagramParamBadge
                          param="tdp"
                          label="Tpr"
                          subLabel="(Rocío)"
                          point={guidePt}
                          displayValue={units === 'IP' ? `${UnitConvert.cToF(tdp).toFixed(1)} °F` : `${tdp.toFixed(1)} °C`}
                          currentNumeric={units === 'IP' ? +UnitConvert.cToF(tdp).toFixed(1) : +tdp.toFixed(1)}
                          step={0.1}
                          unit={units === 'IP' ? '°F' : '°C'}
                          color="#10B981"
                          x={badgeTdpX}
                          y={badgeTdpY}
                          isFixed={guidePt.fixedParams?.includes('tdp') ?? false}
                          isEditing={chartEditingParam?.pointId === guidePt.id && chartEditingParam?.param === 'tdp'}
                          editVal={chartEditVal}
                          onToggleFix={() => handleTogglePointFixParam(guidePt.id, 'tdp')}
                          onStartEdit={() => handleStartChartEdit(guidePt.id, 'tdp', units === 'IP' ? +UnitConvert.cToF(tdp).toFixed(1) : +tdp.toFixed(1))}
                          onCommit={(valStr) => handleCommitChartEdit(guidePt.id, 'tdp', valStr)}
                          onCancel={handleCancelChartEdit}
                          onStep={handleStepChartEdit}
                          onChangeEditVal={setChartEditVal}
                        />
                      )}

                      {/* Axis indicator at bottom */}
                      {showOtherBadges && (
                        <DiagramParamBadge
                          param="tdp"
                          label="Tpr"
                          point={guidePt}
                          displayValue={units === 'IP' ? `${UnitConvert.cToF(tdp).toFixed(1)} °F` : `${tdp.toFixed(1)} °C`}
                          currentNumeric={units === 'IP' ? +UnitConvert.cToF(tdp).toFixed(1) : +tdp.toFixed(1)}
                          step={0.1}
                          unit={units === 'IP' ? '°F' : '°C'}
                          color="#10B981"
                          x={badgeTdpBottomX}
                          y={bottomY - 26}
                          isFixed={guidePt.fixedParams?.includes('tdp') ?? false}
                          isEditing={chartEditingParam?.pointId === guidePt.id && chartEditingParam?.param === 'tdp'}
                          editVal={chartEditVal}
                          onToggleFix={() => handleTogglePointFixParam(guidePt.id, 'tdp')}
                          onStartEdit={() => handleStartChartEdit(guidePt.id, 'tdp', units === 'IP' ? +UnitConvert.cToF(tdp).toFixed(1) : +tdp.toFixed(1))}
                          onCommit={(valStr) => handleCommitChartEdit(guidePt.id, 'tdp', valStr)}
                          onCancel={handleCancelChartEdit}
                          onStep={handleStepChartEdit}
                          onChangeEditVal={setChartEditVal}
                        />
                      )}
                    </g>

                    {/* 4. Wet Bulb Projection (along wet-bulb slope to Línea de Rocío) */}
                    <g className="proyeccion-tbh-linea-de-rocio" opacity={getParamOpacity('twb')}>
                      <line
                        x1={px}
                        y1={py}
                        x2={pWbX}
                        y2={pWbY}
                        stroke="#A855F7"
                        strokeWidth="2.5"
                        strokeDasharray="4,3"
                        className="pointer-events-none"
                      />
                      {/* Drop-line from Línea de Rocío to bottom axis */}
                      <line
                        x1={pWbX}
                        y1={pWbY}
                        x2={bottomTwbX}
                        y2={bottomY}
                        stroke="#A855F7"
                        strokeWidth="1.5"
                        strokeDasharray="3,3"
                        opacity="0.85"
                        className="pointer-events-none"
                      />
                      {/* Target ring planted directly ON the Línea de Rocío */}
                      <circle cx={pWbX} cy={pWbY} r="7.5" fill="#A855F7" stroke="#FFFFFF" strokeWidth="2" filter="drop-shadow(0 0 6px #A855F7)" className="pointer-events-none" />
                      <circle cx={pWbX} cy={pWbY} r="3" fill="#0a0a0c" className="pointer-events-none" />

                      {/* Badge directly beside the Línea de Rocío */}
                      {showOtherBadges && (
                        <DiagramParamBadge
                          param="twb"
                          label="Tbh"
                          subLabel="(Rocío)"
                          point={guidePt}
                          displayValue={units === 'IP' ? `${UnitConvert.cToF(twb).toFixed(1)} °F` : `${twb.toFixed(1)} °C`}
                          currentNumeric={units === 'IP' ? +UnitConvert.cToF(twb).toFixed(1) : +twb.toFixed(1)}
                          step={0.1}
                          unit={units === 'IP' ? '°F' : '°C'}
                          color="#A855F7"
                          x={badgeTwbX}
                          y={badgeTwbY}
                          isFixed={guidePt.fixedParams?.includes('twb') ?? false}
                          isEditing={chartEditingParam?.pointId === guidePt.id && chartEditingParam?.param === 'twb'}
                          editVal={chartEditVal}
                          onToggleFix={() => handleTogglePointFixParam(guidePt.id, 'twb')}
                          onStartEdit={() => handleStartChartEdit(guidePt.id, 'twb', units === 'IP' ? +UnitConvert.cToF(twb).toFixed(1) : +twb.toFixed(1))}
                          onCommit={(valStr) => handleCommitChartEdit(guidePt.id, 'twb', valStr)}
                          onCancel={handleCancelChartEdit}
                          onStep={handleStepChartEdit}
                          onChangeEditVal={setChartEditVal}
                        />
                      )}

                      {/* Axis indicator at bottom */}
                      {showOtherBadges && (
                        <DiagramParamBadge
                          param="twb"
                          label="Tbh"
                          point={guidePt}
                          displayValue={units === 'IP' ? `${UnitConvert.cToF(twb).toFixed(1)} °F` : `${twb.toFixed(1)} °C`}
                          currentNumeric={units === 'IP' ? +UnitConvert.cToF(twb).toFixed(1) : +twb.toFixed(1)}
                          step={0.1}
                          unit={units === 'IP' ? '°F' : '°C'}
                          color="#A855F7"
                          x={badgeTwbBottomX}
                          y={bottomY - 26}
                          isFixed={guidePt.fixedParams?.includes('twb') ?? false}
                          isEditing={chartEditingParam?.pointId === guidePt.id && chartEditingParam?.param === 'twb'}
                          editVal={chartEditVal}
                          onToggleFix={() => handleTogglePointFixParam(guidePt.id, 'twb')}
                          onStartEdit={() => handleStartChartEdit(guidePt.id, 'twb', units === 'IP' ? +UnitConvert.cToF(twb).toFixed(1) : +twb.toFixed(1))}
                          onCommit={(valStr) => handleCommitChartEdit(guidePt.id, 'twb', valStr)}
                          onCancel={handleCancelChartEdit}
                          onStep={handleStepChartEdit}
                          onChangeEditVal={setChartEditVal}
                        />
                      )}
                    </g>

                    {/* 5. Specific Enthalpy Projection (Extended to Outer Enthalpy Scale) */}
                    <g className="proyeccion-h" opacity={getParamOpacity('h')}>
                      <line
                        x1={px}
                        y1={py}
                        x2={pHScaleX}
                        y2={pHScaleY}
                        stroke="#4ADE80"
                        strokeWidth="2.5"
                        strokeDasharray="4,3"
                        className="pointer-events-none"
                      />
                      <circle cx={pHScaleX} cy={pHScaleY} r="6" fill="#4ADE80" stroke="#FFFFFF" strokeWidth="1.5" className="pointer-events-none" />
                      {showOtherBadges && (
                        <DiagramParamBadge
                          param="h"
                          label="h"
                          point={guidePt}
                          displayValue={units === 'IP' ? `${UnitConvert.kJkgToBtuLb(guidePt.h).toFixed(1)} BTU/lb` : `${guidePt.h.toFixed(1)} kJ/kg`}
                          currentNumeric={units === 'IP' ? +UnitConvert.kJkgToBtuLb(guidePt.h).toFixed(1) : +guidePt.h.toFixed(1)}
                          step={0.1}
                          unit={units === 'IP' ? 'BTU/lb' : 'kJ/kg'}
                          color="#4ADE80"
                          x={badgeHX}
                          y={badgeHY}
                          isFixed={guidePt.fixedParams?.includes('h') ?? false}
                          isEditing={chartEditingParam?.pointId === guidePt.id && chartEditingParam?.param === 'h'}
                          editVal={chartEditVal}
                          onToggleFix={() => handleTogglePointFixParam(guidePt.id, 'h')}
                          onStartEdit={() => handleStartChartEdit(guidePt.id, 'h', units === 'IP' ? +UnitConvert.kJkgToBtuLb(guidePt.h).toFixed(1) : +guidePt.h.toFixed(1))}
                          onCommit={(valStr) => handleCommitChartEdit(guidePt.id, 'h', valStr)}
                          onCancel={handleCancelChartEdit}
                          onStep={handleStepChartEdit}
                          onChangeEditVal={setChartEditVal}
                        />
                      )}
                    </g>

                    {/* 6. Relative Humidity Isoline Highlight & Badge */}
                    <g className="proyeccion-rh" opacity={getParamOpacity('rh')}>
                      <path
                        d={`M ${rhP1x} ${rhP1y} Q ${px} ${py} ${rhP2x} ${rhP2y}`}
                        fill="none"
                        stroke="#F43F5E"
                        strokeWidth="3.5"
                        opacity="0.9"
                        className="pointer-events-none"
                      />
                      {showOtherBadges && (
                        <DiagramParamBadge
                          param="rh"
                          label="HR"
                          point={guidePt}
                          displayValue={`${guidePt.rh.toFixed(1)}%`}
                          currentNumeric={+guidePt.rh.toFixed(1)}
                          step={0.1}
                          unit="%"
                          color="#F43F5E"
                          x={badgeRhX}
                          y={badgeRhY}
                          isFixed={guidePt.fixedParams?.includes('rh') ?? false}
                          isEditing={chartEditingParam?.pointId === guidePt.id && chartEditingParam?.param === 'rh'}
                          editVal={chartEditVal}
                          onToggleFix={() => handleTogglePointFixParam(guidePt.id, 'rh')}
                          onStartEdit={() => handleStartChartEdit(guidePt.id, 'rh', +guidePt.rh.toFixed(1))}
                          onCommit={(valStr) => handleCommitChartEdit(guidePt.id, 'rh', valStr)}
                          onCancel={handleCancelChartEdit}
                          onStep={handleStepChartEdit}
                          onChangeEditVal={setChartEditVal}
                        />
                      )}
                    </g>

                    {/* 7. Specific Volume Guideline & Badge */}
                    <g className="proyeccion-v" opacity={getParamOpacity('v')}>
                      <line
                        x1={px + vDx}
                        y1={py + vDy}
                        x2={px - vDx}
                        y2={py - vDy}
                        stroke="#06B6D4"
                        strokeWidth="1.8"
                        strokeDasharray="5,4"
                        opacity="0.8"
                        className="pointer-events-none"
                      />
                      {showOtherBadges && (
                        <DiagramParamBadge
                          param="v"
                          label="v"
                          point={guidePt}
                          displayValue={units === 'IP' ? `${UnitConvert.m3kgToFt3lb(guidePt.v).toFixed(3)} ft³/lb` : `${guidePt.v.toFixed(3)} m³/kg`}
                          currentNumeric={units === 'IP' ? +UnitConvert.m3kgToFt3lb(guidePt.v).toFixed(3) : +guidePt.v.toFixed(3)}
                          step={0.1}
                          unit={units === 'IP' ? 'ft³/lb' : 'm³/kg'}
                          color="#06B6D4"
                          x={badgeVX}
                          y={badgeVY}
                          isFixed={guidePt.fixedParams?.includes('v') ?? false}
                          isEditing={chartEditingParam?.pointId === guidePt.id && chartEditingParam?.param === 'v'}
                          editVal={chartEditVal}
                          onToggleFix={() => handleTogglePointFixParam(guidePt.id, 'v')}
                          onStartEdit={() => handleStartChartEdit(guidePt.id, 'v', units === 'IP' ? +UnitConvert.m3kgToFt3lb(guidePt.v).toFixed(3) : +guidePt.v.toFixed(3))}
                          onCommit={(valStr) => handleCommitChartEdit(guidePt.id, 'v', valStr)}
                          onCancel={handleCancelChartEdit}
                          onStep={handleStepChartEdit}
                          onChangeEditVal={setChartEditVal}
                        />
                      )}
                    </g>
                  </>
                )}
              </g>
            );
          })()}

          {/* Teaching Mixture Rule Overlay (Visual Lever Ruler) */}
          {teachingMixtureInfo && (() => {
            const { point1, point2, mixturePoint, ratio } = teachingMixtureInfo;
            const [p1x, p1y] = coordToPixel(point1.tdb, point1.w);
            const [p2x, p2y] = coordToPixel(point2.tdb, point2.w);
            const [pmx, pmy] = coordToPixel(mixturePoint.tdb, mixturePoint.w);

            return (
              <g className="teaching-mixture-layer pointer-events-none">
                {/* Full baseline dashed line connecting A and B */}
                <line
                  x1={p1x}
                  y1={p1y}
                  x2={p2x}
                  y2={p2y}
                  stroke="#F59E0B"
                  strokeWidth="5"
                  strokeDasharray="7,4"
                  opacity="0.85"
                />

                {/* Outdoor air branch (A -> M) highlighted in blue */}
                <line
                  x1={p1x}
                  y1={p1y}
                  x2={pmx}
                  y2={pmy}
                  stroke="#38BDF8"
                  strokeWidth="5.5"
                  strokeLinecap="round"
                  opacity="0.9"
                />

                {/* Return air branch (M -> B) highlighted in emerald */}
                <line
                  x1={pmx}
                  y1={pmy}
                  x2={p2x}
                  y2={p2y}
                  stroke="#10B981"
                  strokeWidth="5.5"
                  strokeLinecap="round"
                  opacity="0.9"
                />

                {/* Lever Rule Explanatory Callout Banner near Point M (hidden when Ocultar Etiquetas is active) */}
                {layers.pointLabels && (
                  <g transform={`translate(${Math.min(pmx + 18, plotWidth - 140)}, ${Math.max(pmy - 34, margin.top + 20)})`}>
                    <rect
                      x="0"
                      y="0"
                      width="175"
                      height="36"
                      rx="5"
                      fill="#0f172a"
                      stroke="#F59E0B"
                      strokeWidth="1.5"
                      opacity="0.95"
                      filter="drop-shadow(0 2px 8px rgba(0,0,0,0.8))"
                    />
                    <text
                      x="8"
                      y="15"
                      fill="#F59E0B"
                      fontSize="10"
                      fontWeight="bold"
                      fontFamily="Plus Jakarta Sans, sans-serif"
                    >
                      ⚖️ Regla de la Palanca Inversa
                    </text>
                    <text
                      x="8"
                      y="29"
                      fill="#cbd5e1"
                      fontSize="9.5"
                      fontFamily="JetBrains Mono"
                    >
                      {(ratio * 100).toFixed(0)}% Ext. · {((1 - ratio) * 100).toFixed(0)}% Retorno
                    </text>
                  </g>
                )}
              </g>
            );
          })()}

          {/* Interactive State Points */}
          <g className="state-points-layer">
            {/* 1. Point markers and selection halos */}
            {(() => {
              const renderedPointIds = new Set<string>();
              return points.map((pt, ptIdx) => {
                if (!pt || !pt.id || renderedPointIds.has(pt.id)) {
                  return null;
                }
                renderedPointIds.add(pt.id);
                const isPtIsolated = isPointIsolated(pt.id);
                if (hasActiveIsolation && !isPtIsolated && !dimOtherProcesses) {
                  return null;
                }
                const isSelected = pt.id === selectedPointId;
                const ptOpacity = hasActiveIsolation && !isPtIsolated ? 0.15 : (pt.hidden ? 0.85 : 1);
                const [px, py] = coordToPixel(pt.tdb, pt.w);

                return (
                  <g
                    key={`point-${pt.id}-${ptIdx}`}
                    data-point-id={pt.id}
                    transform={`translate(${px}, ${py})`}
                    className={hasActiveIsolation && !isPtIsolated ? 'pointer-events-none' : 'cursor-grab active:cursor-grabbing'}
                    opacity={ptOpacity}
                    style={{ touchAction: 'none' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectPoint(pt.id);
                    setShowPointInspector(true);
                  }}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    setDraggedPointId(pt.id);
                    onSelectPoint(pt.id);
                    setShowPointInspector(true);
                  }}
                  onTouchStart={(e) => {
                    e.stopPropagation();
                    if (e.cancelable) e.preventDefault();
                    setDraggedPointId(pt.id);
                    onSelectPoint(pt.id);
                    setShowPointInspector(true);
                    setIsPanning(false);
                  }}
                  onTouchMove={(e) => {
                    e.stopPropagation();
                    if (e.cancelable) e.preventDefault();
                    if (e.touches.length >= 1) {
                      const t = e.touches[0];
                      const { x: rawPx, y: rawPy } = getSvgCursorPoint(t);
                      let [targetTdb, targetW] = pixelToCoord(rawPx, rawPy);
                      const ws = getSaturationHumidityRatio(targetTdb, pressure);
                      if (pt.fixedParams?.includes('w')) {
                        targetW = pt.fixedValues?.w ?? pt.w;
                      } else if (pt.fixedParams?.includes('tdb')) {
                        targetTdb = pt.fixedValues?.tdb ?? pt.tdb;
                      } else if (pt.fixedParams?.includes('rh')) {
                        const fixedRh = pt.fixedValues?.rh ?? pt.rh;
                        targetW = getWFromTdbRh(targetTdb, fixedRh, pressure);
                      } else if (pt.fixedParams?.includes('h')) {
                        const fixedH = pt.fixedValues?.h ?? pt.h;
                        targetW = getWFromEnthalpy(targetTdb, fixedH);
                      } else if (pt.fixedParams?.includes('twb')) {
                        const fixedTwb = pt.fixedValues?.twb ?? pt.twb;
                        targetW = getWFromTdbTwb(targetTdb, Math.min(targetTdb, fixedTwb), pressure);
                      }
                      targetW = Math.max(0.0001, Math.min(ws, targetW));
                      onUpdatePointCoordinates(pt.id, targetTdb, targetW);
                    }
                  }}
                  onTouchEnd={(e) => {
                    e.stopPropagation();
                    setDraggedPointId(null);
                  }}
                  onTouchCancel={(e) => {
                    e.stopPropagation();
                    setDraggedPointId(null);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelectPoint(pt.id);
                    setContextMenu({
                      type: 'point',
                      clientX: e.clientX,
                      clientY: e.clientY,
                      pointId: pt.id,
                      tdb: pt.tdb,
                      w: pt.w,
                      rh: pt.rh,
                      h: pt.h,
                    });
                  }}
                >
                  {/* Invisible hit-target buffer circle (48px diameter for smooth touchscreen fingers interaction) */}
                  <circle
                    r="24"
                    fill="transparent"
                    className="cursor-grab active:cursor-grabbing"
                    style={{ touchAction: 'none' }}
                  />

                  {/* Active dragging tactile halo */}
                  {draggedPointId === pt.id && (
                    <circle
                      r="20"
                      fill={pt.color}
                      fillOpacity="0.25"
                      stroke={pt.color}
                      strokeWidth="1.5"
                      strokeDasharray="4,2"
                      className="animate-spin"
                      style={{ transformOrigin: '0 0', animationDuration: '3s' }}
                    />
                  )}

                  {isSelected && (
                    <circle
                      r="13"
                      fill="none"
                      stroke={pt.color}
                      strokeWidth="2"
                      strokeDasharray="3,3"
                      className="animate-pulse"
                    />
                  )}
                  <circle
                    r="8"
                    fill={themeStyles.isDark ? '#0F172A' : '#FFFFFF'}
                    stroke={pt.color}
                    strokeWidth={isSelected ? '3' : '2'}
                  />
                  <circle r="4" fill={pt.color} />
                </g>
              );
            });
            })()}

            {/* 2. Anti-collision Point Labels and Leaders (Never overlap each other, lines, or points) */}
            {layers.pointLabels && labelMode !== 'none' &&
              (() => {
                const renderedLabelIds = new Set<string>();
                return labelLayout.placedPointLabels.map((lbl, lblIdx) => {
                  const pt = points.find((p) => p.id === lbl.pointId);
                  if (!pt || pt.hidden || renderedLabelIds.has(lbl.pointId)) return null;
                  renderedLabelIds.add(lbl.pointId);
                  const isPtIsolated = isPointIsolated(pt.id);
                  if (hasActiveIsolation && !isPtIsolated && !dimOtherProcesses) {
                    return null;
                  }
                  const lblOpacity = hasActiveIsolation && !isPtIsolated ? 0.15 : 1;
                  const isSelected = pt.id === selectedPointId;

                  return (
                    <g
                      key={`lbl-${pt.id}-${lblIdx}`}
                      className="cursor-pointer group"
                      opacity={lblOpacity}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectPoint(pt.id);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onSelectPoint(pt.id);
                      setContextMenu({
                        type: 'point',
                        clientX: e.clientX,
                        clientY: e.clientY,
                        pointId: pt.id,
                        tdb: pt.tdb,
                        w: pt.w,
                        rh: pt.rh,
                        h: pt.h,
                      });
                    }}
                  >
                    {/* Leader Line linking Point Circle to Label Badge */}
                    {lbl.hasLeader && (
                      <line
                        x1={lbl.lineStartX}
                        y1={lbl.lineStartY}
                        x2={lbl.lineEndX}
                        y2={lbl.lineEndY}
                        stroke={pt.color}
                        strokeWidth="1.2"
                        strokeDasharray="2,2"
                        opacity="0.85"
                      />
                    )}

                    {/* Non-overlapping Label Badge */}
                    {(() => {
                      const hasFixed = pt.fixedParams && pt.fixedParams.length > 0;
                      const badgeW = lbl.width + (hasFixed ? 12 : 0);
                      return (
                        <g transform={`translate(${lbl.boxX}, ${lbl.boxY})`}>
                          <rect
                            x="0"
                            y="0"
                            width={badgeW}
                            height={lbl.height}
                            rx="4"
                            fill={themeStyles.isDark ? 'rgba(15, 23, 42, 0.94)' : 'rgba(255, 255, 255, 0.97)'}
                            stroke={isSelected ? pt.color : hasFixed ? '#F59E0B' : themeStyles.frameStroke}
                            strokeWidth={isSelected ? '2' : '1.2'}
                            filter={themeStyles.isDark ? 'drop-shadow(0 2px 4px rgba(0,0,0,0.7))' : 'drop-shadow(0 1px 3px rgba(0,0,0,0.12))'}
                          />
                          <circle cx="7" cy={lbl.height / 2} r="2.5" fill={pt.color} />
                          <text
                            x="13"
                            y={lbl.height / 2 + 3.5}
                            fill={themeStyles.isDark ? '#F8FAFC' : '#0F172A'}
                            fontSize="9.5"
                            fontWeight="bold"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {getPointDesignation(pt.name)}
                          </text>
                          {hasFixed && (
                            <g transform={`translate(${badgeW - 11}, ${lbl.height / 2 - 4.5})`}>
                              <title>
                                {`Fijado: ${pt.fixedParams!.map((p) => PARAM_LABELS_ES[p]?.short || p).join(', ')}`}
                              </title>
                              <path
                                d="M 2 1 L 7 1 L 6 4 L 8 6 L 5 6 L 5 9 L 4 9 L 4 6 L 1 6 L 3 4 Z"
                                fill="#F59E0B"
                                stroke="#B45309"
                                strokeWidth="0.5"
                              />
                            </g>
                          )}
                        </g>
                      );
                    })()}
                  </g>
                );
              });
              })()}
          </g>

          {/* Room Condition Line (Recta de Maniobra) & ADP intersection */}
          {showProtractor && activeSHR !== null && activeSHR > 0 && activeSHR <= 1.0 && (() => {
            const refPt = getAshraeReferencePoint(pressure);
            const targetPt = selectedPointId
              ? points.find((p) => p.id === selectedPointId) || { id: 'ref', name: 'Punto Ref. ASHRAE (24°C / 50%)', tdb: refPt.tdb, w: refPt.w }
              : { id: 'ref', name: 'Punto Ref. ASHRAE (24°C / 50%)', tdb: refPt.tdb, w: refPt.w };

            const dWdT = getSlopeFromSHR(activeSHR);
            const adp = calculateADP(targetPt.tdb, targetPt.w, activeSHR, pressure);

            // Starting point at ADP on saturation curve, or zero moisture boundary
            let startT: number;
            let startW: number;
            if (adp) {
              startT = adp.tdbAdp;
              startW = adp.wAdp;
            } else {
              const tZero = targetPt.tdb - targetPt.w / dWdT;
              startT = Math.max(-10, tZero);
              startW = Math.max(0, targetPt.w - dWdT * (targetPt.tdb - startT));
            }

            const [startX, startY] = coordToPixel(startT, startW);
            const [targetX, targetY] = coordToPixel(targetPt.tdb, targetPt.w);

            // Extend towards warmer space condition zone
            const tHigh = Math.min(50, targetPt.tdb + 14);
            const wHigh = targetPt.w + dWdT * (tHigh - targetPt.tdb);
            const [endX, endY] = coordToPixel(tHigh, Math.max(0, wHigh));

            return (
              <g className="shr-maneuver-rcl pointer-events-none">
                {/* Complete Recta de Maniobra guideline */}
                <line
                  x1={startX}
                  y1={startY}
                  x2={endX}
                  y2={endY}
                  stroke="#F59E0B"
                  strokeWidth="2"
                  strokeDasharray="6,4"
                  opacity="0.85"
                />

                {/* Solid emphasis line connecting ADP directly to the active room state point */}
                {adp && (
                  <line
                    x1={startX}
                    y1={startY}
                    x2={targetX}
                    y2={targetY}
                    stroke="#F59E0B"
                    strokeWidth="3.2"
                  />
                )}

                {/* Room Target Point Highlight */}
                <circle cx={targetX} cy={targetY} r="5" fill="#F59E0B" />
                <circle cx={targetX} cy={targetY} r="9" fill="none" stroke="#F59E0B" strokeWidth="1.5" />

                {/* Target Point Condition Label */}
                <g transform={`translate(${targetX + 16}, ${targetY - 12})`}>
                  <rect
                    x="-4"
                    y="-11"
                    width="230"
                    height="20"
                    rx="4"
                    fill={themeStyles.isDark ? 'rgba(15,23,42,0.95)' : 'rgba(255,255,255,0.95)'}
                    stroke="#F59E0B"
                    strokeWidth="1.2"
                    filter="drop-shadow(0 2px 4px rgba(0,0,0,0.4))"
                  />
                  <text
                    x="6"
                    y="3"
                    fill="#F59E0B"
                    fontSize="9"
                    fontWeight="bold"
                    fontFamily="monospace"
                  >
                    Recta Maniobra SHR={activeSHR.toFixed(2)} · {targetPt.name}
                  </text>
                </g>

                {/* Apparatus Dew Point (ADP) Badge or No-Intersection Advisory */}
                {adp ? (
                  <g transform={`translate(${startX}, ${startY})`}>
                    <circle r="5" fill="#EF4444" />
                    <circle r="10" fill="none" stroke="#EF4444" strokeWidth="1.5" strokeDasharray="3,2" />
                    <g transform="translate(14, -6)">
                      <rect
                        x="-4"
                        y="-10"
                        width="190"
                        height="20"
                        rx="4"
                        fill={themeStyles.isDark ? 'rgba(15,23,42,0.95)' : 'rgba(254,242,242,0.95)'}
                        stroke="#EF4444"
                        strokeWidth="1.2"
                        filter="drop-shadow(0 2px 4px rgba(0,0,0,0.4))"
                      />
                      <text x="6" y="4" fill="#EF4444" fontSize="9" fontWeight="bold" fontFamily="monospace">
                        ADP: {adp.tdbAdp.toFixed(1)}°C · {(adp.wAdp * 1000).toFixed(1)}g/kg · {adp.hAdp.toFixed(1)}kJ/kg
                      </text>
                    </g>
                  </g>
                ) : (
                  <g transform={`translate(${startX + 14}, ${startY - 14})`}>
                    <rect
                      x="-4"
                      y="-10"
                      width="260"
                      height="20"
                      rx="4"
                      fill={themeStyles.isDark ? 'rgba(30,27,75,0.95)' : 'rgba(254,243,199,0.95)'}
                      stroke="#F59E0B"
                      strokeWidth="1.2"
                      filter="drop-shadow(0 2px 4px rgba(0,0,0,0.4))"
                    />
                    <text x="6" y="4" fill="#F59E0B" fontSize="8.5" fontWeight="bold" fontFamily="monospace">
                      Sin ADP en saturación (requiere poscalentamiento)
                    </text>
                  </g>
                )}
              </g>
            );
          })()}

        </g>

        {/* Dynamic Precision Crosshairs and Alignment Indicators */}
        {hoverCoords && !isPanning && (
          <g className="precision-crosshairs pointer-events-none">
            {/* Vertical crosshair line to X-axis */}
            <line
              x1={hoverCoords.x}
              y1={margin.top}
              x2={hoverCoords.x}
              y2={margin.top + plotHeight}
              stroke={themeStyles.isDark ? '#38BDF8' : '#0284C7'}
              strokeWidth="1.2"
              strokeDasharray="3,3"
              opacity="0.85"
            />
            {/* Horizontal crosshair line to Y-axis */}
            <line
              x1={margin.left}
              y1={hoverCoords.y}
              x2={margin.left + plotWidth}
              y2={hoverCoords.y}
              stroke={themeStyles.isDark ? '#F59E0B' : '#D97706'}
              strokeWidth="1.2"
              strokeDasharray="3,3"
              opacity="0.85"
            />
            {/* Cursor target reticle */}
            <circle
              cx={hoverCoords.x}
              cy={hoverCoords.y}
              r="4.5"
              fill="none"
              stroke={themeStyles.isDark ? '#38BDF8' : '#0284C7'}
              strokeWidth="1.5"
            />
            <circle
              cx={hoverCoords.x}
              cy={hoverCoords.y}
              r="1.5"
              fill={themeStyles.isDark ? '#38BDF8' : '#0284C7'}
            />

            {/* Compact On-Cursor Tag */}
            {labelMode !== 'none' && (
              <g transform={`translate(${hoverCoords.x + 14}, ${hoverCoords.y - 12})`}>
                <rect
                  x="0"
                  y="-13"
                  width={labelMode === 'basic' ? "112" : "142"}
                  height="22"
                  rx="4"
                  fill={themeStyles.isDark ? 'rgba(10, 10, 12, 0.94)' : 'rgba(255, 255, 255, 0.95)'}
                  stroke={themeStyles.isDark ? '#38BDF8' : '#0284C7'}
                  strokeWidth="1"
                  filter="drop-shadow(0px 2px 4px rgba(0,0,0,0.35))"
                />
                <text
                  x="6"
                  y="1.5"
                  fill={themeStyles.isDark ? '#F8FAFC' : '#0F172A'}
                  fontSize="8.5"
                  fontFamily="Fira Code, monospace"
                  fontWeight="600"
                >
                  {labelMode === 'basic'
                    ? (units === 'IP'
                        ? `${UnitConvert.cToF(hoverCoords.tdb).toFixed(1)}°F · ${(hoverCoords.w * 7000).toFixed(0)}gr`
                        : `${hoverCoords.tdb.toFixed(1)}°C · ${(hoverCoords.w * 1000).toFixed(1)} g/kg`)
                    : (units === 'IP'
                        ? `${UnitConvert.cToF(hoverCoords.tdb).toFixed(1)}°F · ${(hoverCoords.w * 7000).toFixed(0)}gr`
                        : `${hoverCoords.tdb.toFixed(1)}°C · ${(hoverCoords.w * 1000).toFixed(1)}g · ${hoverCoords.rh.toFixed(0)}%`)}
                </text>
              </g>
            )}
          </g>
        )}

        {/* ============================================================ */}
        {/* 3. DYNAMIC SCALED AXES & PLOT FRAME (Carrier / Mollier)    */}
        {/* ============================================================ */}
        <g className="chart-outer-axes pointer-events-none select-none">
          {/* Outer rectangular plot border */}
          <rect
            x={margin.left}
            y={margin.top}
            width={plotWidth}
            height={plotHeight}
            fill="none"
            stroke={themeStyles.axisLine}
            strokeWidth="1.5"
          />

          {chartType === 'carrier' ? (
            /* CARRIER: Bottom Tdb Axis & Right W Axis */
            <>
              {/* Bottom Tdb Axis Ticks & Numbers */}
              <g className="carrier-bottom-axis">
                <line
                  x1={margin.left}
                  y1={margin.top + plotHeight}
                  x2={margin.left + plotWidth}
                  y2={margin.top + plotHeight}
                  stroke={themeStyles.axisLine}
                  strokeWidth="1.5"
                />
                {xTicks.map((t) => {
                  const [px] = coordToPixel(t, bounds.wMin);
                  if (px < margin.left - 1 || px > margin.left + plotWidth + 1) return null;
                  const displayT = units === 'IP' ? UnitConvert.cToF(t).toFixed(0) : t;
                  return (
                    <g key={`carrier-xtick-${t}`}>
                      <line
                        x1={px}
                        y1={margin.top + plotHeight}
                        x2={px}
                        y2={margin.top + plotHeight + 6}
                        stroke={themeStyles.axisLine}
                        strokeWidth="1.2"
                      />
                      <text
                        x={px}
                        y={margin.top + plotHeight + 18}
                        textAnchor="middle"
                        fill={themeStyles.axisText}
                        fontSize="10.5"
                        fontWeight="600"
                        fontFamily="system-ui, -apple-system, sans-serif"
                      >
                        {displayT}
                      </text>
                    </g>
                  );
                })}
                {/* Bottom Axis Label */}
                <text
                  x={margin.left + plotWidth / 2}
                  y={margin.top + plotHeight + 36}
                  textAnchor="middle"
                  fill={themeStyles.axisLabel}
                  fontSize="11"
                  fontWeight="bold"
                  fontFamily="system-ui, -apple-system, sans-serif"
                >
                  Temperatura de Bulbo Seco Tbs [{units === 'IP' ? '°F' : '°C'}] · Presión: {pressure} Pa
                </text>

                {/* Dynamic Cursor Indicator on Bottom Axis */}
                {hoverCoords && !isPanning && labelMode !== 'none' && hoverCoords.x >= margin.left && hoverCoords.x <= margin.left + plotWidth && (
                  <g className="cursor-indicator-x">
                    <polygon
                      points={`${hoverCoords.x},${margin.top + plotHeight} ${hoverCoords.x - 4},${margin.top + plotHeight + 6} ${hoverCoords.x + 4},${margin.top + plotHeight + 6}`}
                      fill={themeStyles.isDark ? '#38BDF8' : '#0284C7'}
                    />
                    <rect
                      x={hoverCoords.x - 22}
                      y={margin.top + plotHeight + 6}
                      width="44"
                      height="15"
                      rx="3"
                      fill={themeStyles.isDark ? '#0F172A' : '#0284C7'}
                      stroke={themeStyles.isDark ? '#38BDF8' : '#0284C7'}
                      strokeWidth="1"
                    />
                    <text
                      x={hoverCoords.x}
                      y={margin.top + plotHeight + 17}
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="9"
                      fontWeight="bold"
                      fontFamily="monospace"
                    >
                      {units === 'IP' ? `${UnitConvert.cToF(hoverCoords.tdb).toFixed(1)}°F` : `${hoverCoords.tdb.toFixed(1)}°C`}
                    </text>
                  </g>
                )}
              </g>

              {/* Right Humidity Ratio Axis Ticks & Numbers */}
              <g className="carrier-right-axis">
                <line
                  x1={margin.left + plotWidth}
                  y1={margin.top}
                  x2={margin.left + plotWidth}
                  y2={margin.top + plotHeight}
                  stroke={themeStyles.axisLine}
                  strokeWidth="1.5"
                />
                {yTicks.map((wG) => {
                  const [, py] = coordToPixel(bounds.tdbMax, wG / 1000);
                  if (py < margin.top - 1 || py > margin.top + plotHeight + 1) return null;
                  const displayW = units === 'IP' ? ((wG / 1000) * 7000).toFixed(0) : wG;
                  return (
                    <g key={`carrier-ytick-${wG}`}>
                      <line
                        x1={margin.left + plotWidth}
                        y1={py}
                        x2={margin.left + plotWidth + 6}
                        y2={py}
                        stroke={themeStyles.axisLine}
                        strokeWidth="1.2"
                      />
                      <text
                        x={margin.left + plotWidth + 9}
                        y={py + 3.5}
                        textAnchor="start"
                        fill={themeStyles.axisText}
                        fontSize="9.5"
                        fontWeight="600"
                        fontFamily="monospace"
                      >
                        {displayW}
                      </text>
                    </g>
                  );
                })}
                {/* Right Axis Label */}
                <text
                  x={margin.left + plotWidth + 50}
                  y={margin.top + plotHeight / 2}
                  textAnchor="middle"
                  transform={`rotate(-90, ${margin.left + plotWidth + 50}, ${margin.top + plotHeight / 2})`}
                  fill={themeStyles.axisLabel}
                  fontSize="11"
                  fontWeight="bold"
                  fontFamily="system-ui, -apple-system, sans-serif"
                >
                  Humedad Específica W [{units === 'IP' ? 'gr/lb' : 'g/kg(a.s.)'}]
                </text>

                {/* Dynamic Cursor Indicator on Right Axis */}
                {hoverCoords && !isPanning && labelMode !== 'none' && hoverCoords.y >= margin.top && hoverCoords.y <= margin.top + plotHeight && (
                  <g className="cursor-indicator-y">
                    <polygon
                      points={`${margin.left + plotWidth},${hoverCoords.y} ${margin.left + plotWidth + 6},${hoverCoords.y - 4} ${margin.left + plotWidth + 6},${hoverCoords.y + 4}`}
                      fill={themeStyles.isDark ? '#F59E0B' : '#D97706'}
                    />
                    <rect
                      x={margin.left + plotWidth + 6}
                      y={hoverCoords.y - 7}
                      width="40"
                      height="15"
                      rx="3"
                      fill={themeStyles.isDark ? '#0F172A' : '#D97706'}
                      stroke={themeStyles.isDark ? '#F59E0B' : '#D97706'}
                      strokeWidth="1"
                    />
                    <text
                      x={margin.left + plotWidth + 26}
                      y={hoverCoords.y + 4}
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="8.5"
                      fontWeight="bold"
                      fontFamily="monospace"
                    >
                      {units === 'IP' ? `${(hoverCoords.w * 7000).toFixed(0)}gr` : `${(hoverCoords.w * 1000).toFixed(1)}g`}
                    </text>
                  </g>
                )}
              </g>
            </>
          ) : (
            /* MOLLIER: Left Tdb Axis & Top W Axis */
            <>
              {/* Left Tdb Axis Ticks & Numbers */}
              <g className="mollier-left-axis">
                <line
                  x1={margin.left}
                  y1={margin.top}
                  x2={margin.left}
                  y2={margin.top + plotHeight}
                  stroke={themeStyles.axisLine}
                  strokeWidth="1.5"
                />
                {xTicks.map((t) => {
                  const [, py] = coordToPixel(t, bounds.wMin);
                  if (py < margin.top - 1 || py > margin.top + plotHeight + 1) return null;
                  const displayT = units === 'IP' ? UnitConvert.cToF(t).toFixed(0) : t;
                  return (
                    <g key={`mollier-xtick-${t}`}>
                      <line
                        x1={margin.left - 6}
                        y1={py}
                        x2={margin.left}
                        y2={py}
                        stroke={themeStyles.axisLine}
                        strokeWidth="1.2"
                      />
                      <text
                        x={margin.left - 9}
                        y={py + 3.5}
                        textAnchor="end"
                        fill={themeStyles.axisText}
                        fontSize="10"
                        fontWeight="600"
                        fontFamily="system-ui, -apple-system, sans-serif"
                      >
                        {displayT}
                      </text>
                    </g>
                  );
                })}
                {/* Left Axis Label */}
                <text
                  x={margin.left - 42}
                  y={margin.top + plotHeight / 2}
                  textAnchor="middle"
                  transform={`rotate(-90, ${margin.left - 42}, ${margin.top + plotHeight / 2})`}
                  fill={themeStyles.axisLabel}
                  fontSize="11"
                  fontWeight="bold"
                  fontFamily="system-ui, -apple-system, sans-serif"
                >
                  Temperatura Tbs [{units === 'IP' ? '°F' : '°C'}]
                </text>

                {/* Dynamic Cursor Indicator on Left Axis */}
                {hoverCoords && !isPanning && labelMode !== 'none' && hoverCoords.y >= margin.top && hoverCoords.y <= margin.top + plotHeight && (
                  <g className="cursor-indicator-mollier-t">
                    <polygon
                      points={`${margin.left},${hoverCoords.y} ${margin.left - 6},${hoverCoords.y - 4} ${margin.left - 6},${hoverCoords.y + 4}`}
                      fill={themeStyles.isDark ? '#38BDF8' : '#0284C7'}
                    />
                    <rect
                      x={margin.left - 46}
                      y={hoverCoords.y - 7}
                      width="40"
                      height="15"
                      rx="3"
                      fill={themeStyles.isDark ? '#0F172A' : '#0284C7'}
                      stroke={themeStyles.isDark ? '#38BDF8' : '#0284C7'}
                      strokeWidth="1"
                    />
                    <text
                      x={margin.left - 26}
                      y={hoverCoords.y + 4}
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="8.5"
                      fontWeight="bold"
                      fontFamily="monospace"
                    >
                      {units === 'IP' ? `${UnitConvert.cToF(hoverCoords.tdb).toFixed(1)}°F` : `${hoverCoords.tdb.toFixed(1)}°C`}
                    </text>
                  </g>
                )}
              </g>

              {/* Top W Axis Ticks & Numbers */}
              <g className="mollier-top-axis">
                <line
                  x1={margin.left}
                  y1={margin.top}
                  x2={margin.left + plotWidth}
                  y2={margin.top}
                  stroke={themeStyles.axisLine}
                  strokeWidth="1.5"
                />
                {yTicks.map((wG) => {
                  const [px] = coordToPixel(bounds.tdbMin, wG / 1000);
                  if (px < margin.left - 1 || px > margin.left + plotWidth + 1) return null;
                  const displayW = units === 'IP' ? ((wG / 1000) * 7000).toFixed(0) : wG;
                  return (
                    <g key={`mollier-ytick-${wG}`}>
                      <line
                        x1={px}
                        y1={margin.top - 6}
                        x2={px}
                        y2={margin.top}
                        stroke={themeStyles.axisLine}
                        strokeWidth="1.2"
                      />
                      <text
                        x={px}
                        y={margin.top - 10}
                        textAnchor="middle"
                        fill={themeStyles.axisText}
                        fontSize="10"
                        fontWeight="600"
                        fontFamily="monospace"
                      >
                        {displayW}
                      </text>
                    </g>
                  );
                })}
                {/* Top Axis Label */}
                <text
                  x={margin.left + plotWidth / 2}
                  y={margin.top - 26}
                  textAnchor="middle"
                  fill={themeStyles.axisLabel}
                  fontSize="11"
                  fontWeight="bold"
                  fontFamily="system-ui, -apple-system, sans-serif"
                >
                  Humedad Específica W [{units === 'IP' ? 'gr/lb' : 'g/kg(a.s.)'}] · Presión: {pressure} Pa
                </text>

                {/* Dynamic Cursor Indicator on Top Axis */}
                {hoverCoords && !isPanning && labelMode !== 'none' && hoverCoords.x >= margin.left && hoverCoords.x <= margin.left + plotWidth && (
                  <g className="cursor-indicator-mollier-w">
                    <polygon
                      points={`${hoverCoords.x},${margin.top} ${hoverCoords.x - 4},${margin.top - 6} ${hoverCoords.x + 4},${margin.top - 6}`}
                      fill={themeStyles.isDark ? '#F59E0B' : '#D97706'}
                    />
                    <rect
                      x={hoverCoords.x - 20}
                      y={margin.top - 21}
                      width="40"
                      height="15"
                      rx="3"
                      fill={themeStyles.isDark ? '#0F172A' : '#D97706'}
                      stroke={themeStyles.isDark ? '#F59E0B' : '#D97706'}
                      strokeWidth="1"
                    />
                    <text
                      x={hoverCoords.x}
                      y={margin.top - 10}
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="8.5"
                      fontWeight="bold"
                      fontFamily="monospace"
                    >
                      {units === 'IP' ? `${(hoverCoords.w * 7000).toFixed(0)}gr` : `${(hoverCoords.w * 1000).toFixed(1)}g`}
                    </text>
                  </g>
                )}
              </g>
            </>
          )}
        </g>
      </svg>

      {/* Whiteboard Annotation Overlay for Interactive Whiteboard (PDI) */}
      {showWhiteboard && (
        <WhiteboardAnnotationOverlay
          containerRef={chartContainerRef}
          isProjectorHighContrast={projectorHighContrast}
          onZoomIn={handleZoomIn}
          onZoomOut={handleZoomOut}
          onZoom100={handleSetZoom100}
          currentZoom={Math.round((viewBoxWidth / viewBox.width) * 100)}
          onCenterDiagram={handleCenterDiagram}
          onResetBounds={handleResetBounds}
          isPanZoomLocked={isPanZoomLocked}
          onTogglePanZoomLocked={togglePanZoomLocked}
          onClose={() => setShowWhiteboard(false)}
        />
      )}

      {/* Context Menu (Right-click on Points, Processes, or Canvas) */}
      {contextMenu && (
        <ChartContextMenu
          menu={contextMenu}
          onClose={() => setContextMenu(null)}
          points={points}
          processes={processes}
          selectedPointId={selectedPointId}
          onSelectPoint={onSelectPoint}
          onCenterPoint={handleCenterPoint}
          onCenterProcess={handleCenterProcess}
          onZoomAll={handleSetZoom100}
          onCenterCycle={handleCenterCycle}
          onResetBounds={handleResetBounds}
          onAddPointAtCoordinates={onAddPointAtCoordinates}
          onDeletePoint={onDeletePoint}
          onDeleteProcess={onDeleteProcess}
          onDuplicatePoint={onDuplicatePoint}
          isolatedProcessInfo={isolatedProcessInfo}
          onSetIsolatedProcessInfo={onSetIsolatedProcessInfo}
          dimOtherProcesses={dimOtherProcesses}
          onToggleDimOtherProcesses={() => setDimOtherProcesses(!dimOtherProcesses)}
          showProtractor={showProtractor}
          onToggleProtractor={handleToggleProtractor}
          showEnthalpyDeviations={showEnthalpyDeviations}
          onToggleEnthalpyDeviations={() => setShowEnthalpyDeviations(!showEnthalpyDeviations)}
          onLocateModuleInAhu={onLocateModuleInAhu}
          isSplitView={isSplitView}
          isPanZoomLocked={isPanZoomLocked}
          onTogglePanZoomLock={togglePanZoomLocked}
          onToggleFixParam={handleTogglePointFixParam}
          onClearFixedParams={handleClearPointFixedParams}
          onOpenDaikinActions={(pointId) => {
            setDaikinModalPointId(pointId);
            setIsDaikinModalOpen(true);
          }}
        />
      )}

      {/* Daikin Actions Modal (14 Modular Psychrometric Actions) */}
      <DaikinActionsModal
        isOpen={isDaikinModalOpen}
        onClose={() => setIsDaikinModalOpen(false)}
        points={points}
        pressure={pressure}
        units={units}
        initialFromPointId={daikinModalPointId || selectedPointId}
        onApplyAction={(res) => {
          if (onApplyDaikinAction) {
            onApplyDaikinAction(res);
          } else {
            if (!points.some((p) => p.id === res.toPoint.id)) {
              onAddPointAtCoordinates(res.toPoint.tdb, res.toPoint.w);
            }
          }
          onSelectPoint(res.toPoint.id);
        }}
        onAddPointAtCoordinates={onAddPointAtCoordinates}
      />
    </div>
  );
};
