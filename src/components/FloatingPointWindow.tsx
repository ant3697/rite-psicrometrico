import React, { useState, useRef, useEffect, useCallback } from 'react';
import { StatePoint, UnitSystem, PsychroParamKey } from '../types/psychrometrics';
import { calculateFangerPMV, UnitConvert, isPointInASHRAE55Comfort, PARAM_LABELS_ES } from '../utils/psychrolib';
import {
  Minus,
  Maximize2,
  Minimize2,
  X,
  GripHorizontal,
  Eye,
  EyeOff,
  Trash2,
  Thermometer,
  Droplets,
  Activity,
  Wind,
  Layers,
  Sparkles,
  Pin,
  Edit2,
  Check,
  Crosshair,
  Plus,
  MousePointer,
  Zap,
} from 'lucide-react';

export interface FloatingPointWindowProps {
  point?: StatePoint | null;
  allPoints?: StatePoint[];
  onSelectPoint?: (id: string) => void;
  onClose: () => void;
  onToggleHidePoint?: (id: string) => void;
  onDeletePoint?: (id: string) => void;
  onToggleFixParam?: (pointId: string, param: PsychroParamKey) => void;
  onClearFixedParams?: (pointId: string) => void;
  onCommitParamValue?: (pointId: string, param: PsychroParamKey, val: number) => void;
  containerRef?: React.RefObject<HTMLDivElement | null>;
  units?: UnitSystem;
  storageKey?: string;
  defaultPosition?: { x: number; y: number };
  cursorCoords?: {
    tdb: number;
    w: number;
    rh: number;
    h: number;
    twb: number;
    tdp?: number;
    v?: number;
  } | null;
  isCursorLive?: boolean;
  isDraggingPoint?: boolean;
  chartType?: 'carrier' | 'mollier';
  onAddPointAtCoordinates?: (tdb: number, w: number) => void;
  onOpenDaikinModal?: () => void;
  onUpdatePoint?: (point: StatePoint) => void;
  onUpdateAirflow?: (pointId: string, volumeFlow: number, massFlow: number) => void;
}

export const FloatingPointWindow: React.FC<FloatingPointWindowProps> = ({
  point,
  allPoints = [],
  onSelectPoint,
  onClose,
  onToggleHidePoint,
  onDeletePoint,
  onToggleFixParam,
  onClearFixedParams,
  onCommitParamValue,
  containerRef,
  units = 'SI',
  storageKey = 'psychro_point_window_pos',
  defaultPosition,
  cursorCoords,
  isCursorLive = false,
  isDraggingPoint = false,
  chartType = 'carrier',
  onAddPointAtCoordinates,
  onOpenDaikinModal,
  onUpdatePoint,
  onUpdateAirflow,
}) => {
  // Window states: 'normal' | 'minimized' | 'maximized'
  const [isMinimized, setIsMinimized] = useState<boolean>(false);
  const [isMaximized, setIsMaximized] = useState<boolean>(false);

  // View mode: 'point' (Punto siempre activo por defecto) | 'cursor' (Cursor de inspección)
  const [viewMode, setViewMode] = useState<'point' | 'cursor'>('point');

  // Asegurar que la pestaña Punto esté siempre activa por defecto al haber un punto seleccionado
  useEffect(() => {
    if (point?.id) {
      setViewMode('point');
    }
  }, [point?.id]);

  // Inline numeric edit state
  const [editingParam, setEditingParam] = useState<PsychroParamKey | null>(null);
  const [editVal, setEditVal] = useState<string>('');

  // Inline airflow editing state (m³/h, kg/s, kg/h) - Siempre activo y habilitado para entrada directa
  const [flowEditUnit, setFlowEditUnit] = useState<'kgs' | 'm3h' | 'kgh'>('kgs');
  const [flowEditVal, setFlowEditVal] = useState<string>(() => {
    const m = point?.massFlow ?? 0.648;
    return Number(m.toFixed(3)).toString();
  });

  // Mantener flowEditVal sincronizado cuando cambia el punto o la unidad seleccionada
  useEffect(() => {
    if (!point) return;
    const specVol = Math.max(0.1, point.v || 0.85);
    if (flowEditUnit === 'kgs') {
      const m = point.massFlow ?? (point.volumeFlow ? point.volumeFlow / (3600 * specVol) : 0.648);
      setFlowEditVal(Number(m.toFixed(3)).toString());
    } else if (flowEditUnit === 'm3h') {
      const v = point.volumeFlow ?? (point.massFlow ? point.massFlow * 3600 * specVol : 2000);
      setFlowEditVal(Math.round(v).toString());
    } else {
      const kh = (point.massFlow ?? 0.648) * 3600;
      setFlowEditVal(Math.round(kh).toString());
    }
  }, [point?.id, point?.massFlow, point?.volumeFlow, flowEditUnit]);

  // Aplicar cambio de caudal en tiempo real al punto seleccionado
  const handleFlowInputChange = (raw: string, unitOverride?: 'kgs' | 'm3h' | 'kgh') => {
    setFlowEditVal(raw);
    if (!point) return;
    const clean = raw.trim().replace(',', '.');
    const val = parseFloat(clean);
    if (isNaN(val) || val <= 0) return;
    const currentUnit = unitOverride || flowEditUnit;
    const specVol = Math.max(0.1, point.v || 0.85);
    let mDot: number;
    let vFlow: number;
    if (currentUnit === 'kgs') {
      mDot = val;
      vFlow = Math.round(val * 3600 * specVol);
    } else if (currentUnit === 'kgh') {
      mDot = val / 3600;
      vFlow = Math.round(val * specVol);
    } else {
      vFlow = Math.round(val);
      mDot = (val / 3600) * (1 / specVol);
    }

    if (onUpdateAirflow) {
      onUpdateAirflow(point.id, vFlow, mDot);
    } else if (onUpdatePoint) {
      onUpdatePoint({
        ...point,
        volumeFlow: vFlow,
        massFlow: mDot,
      });
    }
  };

  const handleStepFlow = (delta: number) => {
    if (!point) return;
    const cur = parseFloat(flowEditVal) || 0;
    const step = flowEditUnit === 'kgs' ? 0.1 : flowEditUnit === 'kgh' ? 100 : 100;
    const next = Math.max(0.01, +(cur + delta * step).toFixed(flowEditUnit === 'kgs' ? 3 : 0));
    handleFlowInputChange(next.toString());
  };

  // Position on chart canvas
  const [position, setPosition] = useState<{ x: number; y: number }>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
          return parsed;
        }
      }
    } catch {
      // ignore
    }
    return defaultPosition || { x: 24, y: 76 };
  });

  // Dragging state
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const dragStartRef = useRef<{ mouseX: number; mouseY: number; startX: number; startY: number }>({
    mouseX: 0,
    mouseY: 0,
    startX: 0,
    startY: 0,
  });

  const windowRef = useRef<HTMLDivElement>(null);

  // Clamp position inside container
  const clampPosition = useCallback(
    (x: number, y: number) => {
      const container = containerRef?.current;
      const windowEl = windowRef.current;
      if (!container || !windowEl) return { x, y };

      const containerRect = container.getBoundingClientRect();
      const windowRect = windowEl.getBoundingClientRect();

      const minX = 8;
      const minY = 8;
      const maxX = Math.max(minX, containerRect.width - windowRect.width - 8);
      const maxY = Math.max(minY, containerRect.height - windowRect.height - 8);

      return {
        x: Math.max(minX, Math.min(maxX, x)),
        y: Math.max(minY, Math.min(maxY, y)),
      };
    },
    [containerRef]
  );

  // Handle drag start
  const handlePointerDown = (e: React.PointerEvent) => {
    // Prevent dragging when clicking interactive buttons or inputs
    if ((e.target as HTMLElement).closest('button, input, select')) return;

    e.preventDefault();
    e.stopPropagation();

    setIsDragging(true);
    dragStartRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      startX: position.x,
      startY: position.y,
    };

    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDragging) return;
    e.preventDefault();

    const dx = e.clientX - dragStartRef.current.mouseX;
    const dy = e.clientY - dragStartRef.current.mouseY;

    const newX = dragStartRef.current.startX + dx;
    const newY = dragStartRef.current.startY + dy;

    const clamped = clampPosition(newX, newY);
    setPosition(clamped);
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (isDragging) {
      setIsDragging(false);
      try {
        localStorage.setItem(storageKey, JSON.stringify(position));
      } catch {
        // ignore
      }
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  // Keep inside bounds on resize
  useEffect(() => {
    const handleResize = () => {
      setPosition((prev) => clampPosition(prev.x, prev.y));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [clampPosition]);

  // Calculated thermal comfort estimate (Fanger PMV & PPD) when point exists
  const fangerEstimate = point
    ? calculateFangerPMV(point.tdb, point.rh, point.tdb, 0.15, 1.2, 0.5)
    : null;
  const isAshraeSummer = point ? isPointInASHRAE55Comfort(point.tdb, point.w, 'summer') : false;
  const isAshraeWinter = point ? isPointInASHRAE55Comfort(point.tdb, point.w, 'winter') : false;

  const isFixed = (param: PsychroParamKey) => point?.fixedParams?.includes(param) ?? false;

  const handleCommit = (param: PsychroParamKey, raw: string) => {
    if (!point) return;
    const clean = raw.trim().replace(',', '.');
    const val = parseFloat(clean);
    if (!isNaN(val) && isFinite(val) && onCommitParamValue) {
      onCommitParamValue(point.id, param, val);
    }
    setEditingParam(null);
  };

  const handleStep = (delta: number) => {
    setEditVal((prev) => {
      const cur = parseFloat(prev.replace(',', '.')) || 0;
      const next = +(cur + delta).toFixed(2);
      return next.toFixed(1);
    });
  };

  return (
    <div
      ref={windowRef}
      style={{
        transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
        touchAction: 'none',
      }}
      className={`absolute top-0 left-0 z-30 transition-shadow select-none ${
        isMaximized
          ? 'w-[520px] max-w-[96vw]'
          : isMinimized
          ? 'w-auto min-w-[280px] max-w-md'
          : viewMode === 'cursor'
          ? 'w-[360px] max-w-[92vw]'
          : 'w-[400px] max-w-[92vw]'
      }`}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <div
        className={`bg-slate-950/95 backdrop-blur-md rounded-2xl border transition-all shadow-2xl text-xs overflow-hidden ${
          isDragging ? 'border-amber-400 shadow-[0_0_25px_rgba(251,191,36,0.25)]' : 'border-amber-400/50'
        }`}
      >
        {/* Window Title Bar & Drag Handle */}
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className={`px-3 py-2 bg-gradient-to-r from-slate-900/95 to-slate-950/95 border-b border-white/10 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing select-none ${
            isDragging ? 'cursor-grabbing' : ''
          }`}
          title="Arrastra para mover la ventana unificada por el área del gráfico"
        >
          {/* Left: Drag grip, Window Title & Live indicator */}
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <GripHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" />

            {point ? (
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0 ring-2 ring-white/20"
                style={{ backgroundColor: point.color }}
                title={`Punto activo: ${point.name}`}
              />
            ) : (
              <Crosshair className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            )}

            <div className="truncate flex items-center gap-1.5 font-bold text-amber-300 min-w-0">
              <span className="truncate">
                {point ? point.name : 'Valores Psicrométricos'}
              </span>

              {/* Minimized quick preview pill */}
              {isMinimized ? (
                <div className="flex items-center gap-1.5 font-mono text-[10px] overflow-hidden ml-1">
                  {point && (
                    <span className="text-emerald-400 bg-black/60 px-1.5 py-0.5 rounded border border-emerald-500/30 truncate">
                      {units === 'IP'
                        ? `${UnitConvert.cToF(point.tdb).toFixed(1)}°F · ${point.rh.toFixed(0)}%`
                        : `${point.tdb.toFixed(1)}°C · ${point.rh.toFixed(0)}%`}
                    </span>
                  )}
                  {cursorCoords && (
                    <span className="text-cyan-300 bg-cyan-950/70 px-1.5 py-0.5 rounded border border-cyan-500/30 truncate flex items-center gap-1">
                      <span className={`w-1.5 h-1.5 rounded-full ${isCursorLive ? 'bg-cyan-400 animate-pulse' : 'bg-slate-400'}`} />
                      Cursor: {units === 'IP'
                        ? `${UnitConvert.cToF(cursorCoords.tdb).toFixed(1)}°F`
                        : `${cursorCoords.tdb.toFixed(1)}°C`}
                    </span>
                  )}
                </div>
              ) : (
                <span className="text-[10px] text-emerald-400 font-normal hidden sm:inline shrink-0">
                  · Valores en Vivo
                </span>
              )}
            </div>
          </div>

          {/* Right: Window Controls */}
          <div className="flex items-center gap-1 shrink-0">
            {/* Ocultar / Mostrar Etiquetas de Valores del Punto */}
            {point && onToggleHidePoint && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleHidePoint(point.id);
                }}
                className={`p-1 rounded-md transition-colors cursor-pointer ${
                  point.hidden
                    ? 'text-amber-400 bg-amber-400/20 hover:bg-amber-400/30 ring-1 ring-amber-400/40'
                    : 'text-slate-400 hover:text-cyan-300 hover:bg-white/10'
                }`}
                title={point.hidden ? 'Mostrar etiquetas de valores en el diagrama' : 'Ocultar etiquetas de valores sobre el diagrama'}
              >
                {point.hidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            )}

            {/* Eliminar Punto del Gráfico */}
            {point && onDeletePoint && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeletePoint(point.id);
                }}
                className="p-1 rounded-md text-slate-400 hover:text-rose-400 hover:bg-rose-500/20 transition-colors cursor-pointer"
                title="Eliminar punto seleccionado del gráfico"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}

            {/* Separator */}
            <span className="w-px h-3.5 bg-white/15 mx-0.5 shrink-0" />

            {/* Minimizar / Restaurar */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsMinimized((prev) => !prev);
                if (isMaximized) setIsMaximized(false);
              }}
              className={`p-1 rounded-md transition-colors cursor-pointer ${
                isMinimized
                  ? 'text-amber-300 bg-amber-400/20'
                  : 'text-slate-400 hover:text-amber-300 hover:bg-white/10'
              }`}
              title={isMinimized ? 'Restaurar tamaño' : 'Minimizar ventana'}
            >
              <Minus className="w-3.5 h-3.5" />
            </button>

            {/* Maximizar / Normal */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsMaximized((prev) => !prev);
                if (isMinimized) setIsMinimized(false);
              }}
              className={`p-1 rounded-md transition-colors cursor-pointer ${
                isMaximized
                  ? 'text-amber-300 bg-amber-400/20'
                  : 'text-slate-400 hover:text-amber-300 hover:bg-white/10'
              }`}
              title={isMaximized ? 'Restaurar tamaño estándar' : 'Maximizar ventana (análisis extendido)'}
            >
              {isMaximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>

            {/* Cerrar */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              className="p-1 rounded-md text-slate-400 hover:text-rose-400 hover:bg-rose-500/20 transition-colors cursor-pointer ml-0.5"
              title="Cerrar ventana de valores"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* View Mode Switcher & Points Switcher Tabs (Unified Header Controls) */}
        {!isMinimized && (
          <div className="px-3 py-1.5 bg-black/40 border-b border-white/5 flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
            {/* View Mode Selector: Punto (Activo por Defecto) | Cursor */}
            <div className="flex items-center gap-1 bg-slate-900/90 p-0.5 rounded-lg border border-white/10">
              <button
                type="button"
                onClick={() => setViewMode('point')}
                className={`px-3 py-1 rounded-md font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                  viewMode === 'point'
                    ? 'bg-amber-400 text-black shadow-sm font-bold ring-1 ring-amber-300'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Pestaña Punto: Valores termodinámicos, parámetros en vivo y caudal del punto seleccionado"
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: point ? point.color : '#fbbf24' }}
                />
                <span>Punto</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('cursor')}
                className={`px-3 py-1 rounded-md font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                  viewMode === 'cursor'
                    ? 'bg-cyan-400 text-black shadow-sm font-bold ring-1 ring-cyan-300'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Pestaña Cursor: Lectura instantánea de coordenadas bajo el cursor"
              >
                <Crosshair className="w-3 h-3" />
                <span>Cursor</span>
              </button>
            </div>

            {/* Point Switcher Tabs (if multiple points exist) */}
            {allPoints.length > 0 && viewMode !== 'cursor' && (
              <div className="flex items-center gap-1 overflow-x-auto max-w-[200px] scrollbar-none">
                {allPoints.map((p) => {
                  const isSelected = point && p.id === point.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectPoint && onSelectPoint(p.id);
                      }}
                      className={`px-1.5 py-0.5 rounded font-mono font-bold transition-all cursor-pointer flex items-center gap-1 shrink-0 ${
                        isSelected
                          ? 'bg-amber-400/90 text-black shadow-sm'
                          : 'bg-white/5 text-slate-300 hover:text-white hover:bg-white/10 border border-white/10'
                      }`}
                      title={`Seleccionar ${p.name}`}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0 ring-1 ring-white/20"
                        style={{ backgroundColor: p.color }}
                      />
                      <span>{p.name.split(':')[0]}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Acciones Psicrométricas Quick Button */}
            {onOpenDaikinModal && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenDaikinModal();
                }}
                className="px-2 py-0.5 rounded font-bold text-[10px] text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 flex items-center gap-1 cursor-pointer transition-colors ml-auto"
                title="Abrir Acciones Psicrométricas Modulares (14 procesos)"
              >
                <Zap className="w-3 h-3 text-amber-400 fill-amber-400" />
                <span>Acciones</span>
              </button>
            )}
          </div>
        )}

        {/* Window Body: Not rendered when minimized */}
        {!isMinimized && (
          <div className="p-3 space-y-3">
            {/* ======================================================== */}
            {/* SECCIÓN 1: CURSOR DINÁMICO (EN VIVO FUERA DEL GRÁFICO)  */}
            {/* ======================================================== */}
            {viewMode === 'cursor' && (() => {
              const coords = cursorCoords;
              return (
                <div className="bg-slate-900/80 rounded-xl border border-cyan-500/40 p-2.5 space-y-2 shadow-inner">
                  {/* Cursor Header */}
                  <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-cyan-500/20">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-cyan-300">
                      <Crosshair className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Cursor Dinámico</span>
                      <span
                        className={`w-2 h-2 rounded-full ${
                          isCursorLive ? 'bg-cyan-400 animate-pulse ring-2 ring-cyan-400/30' : 'bg-slate-500'
                        }`}
                        title={isCursorLive ? 'Rastreando cursor en vivo' : 'Última posición del cursor'}
                      />
                      <span className="text-[9.5px] font-normal text-slate-400 font-sans">
                        {isCursorLive ? '(En vivo)' : '(Última pos.)'}
                      </span>
                    </div>

                    {/* Quick Button: Create point at cursor coordinates */}
                    {onAddPointAtCoordinates && coords && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAddPointAtCoordinates(coords.tdb, coords.w);
                        }}
                        className="px-2 py-0.5 rounded-md bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 text-[10px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-sm active:scale-95"
                        title="Crear un nuevo punto en las coordenadas actuales del cursor"
                      >
                        <Plus className="w-3 h-3 text-cyan-300" />
                        <span>Crear Punto Aquí</span>
                      </button>
                    )}
                  </div>

                  {/* 7 Cursor Values Grid */}
                  {coords ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 font-mono text-[11px] tabular-nums">
                      {/* Tbs */}
                      <div className="bg-black/40 px-2 py-1 rounded border border-amber-500/20 flex justify-between items-center">
                        <span className="text-amber-400 font-bold text-[10.5px]">Tbs:</span>
                        <span className="text-white font-bold">
                          {units === 'IP'
                            ? `${UnitConvert.cToF(coords.tdb).toFixed(1)}°F`
                            : `${coords.tdb.toFixed(1)}°C`}
                        </span>
                      </div>

                      {/* HR */}
                      <div className="bg-black/40 px-2 py-1 rounded border border-rose-500/20 flex justify-between items-center">
                        <span className="text-rose-400 font-bold text-[10.5px]">HR:</span>
                        <span className="text-white font-bold">{coords.rh.toFixed(1)}%</span>
                      </div>

                      {/* Tbh */}
                      <div className="bg-black/40 px-2 py-1 rounded border border-purple-500/20 flex justify-between items-center">
                        <span className="text-purple-400 font-bold text-[10.5px]">Tbh:</span>
                        <span className="text-white font-bold">
                          {units === 'IP'
                            ? `${UnitConvert.cToF(coords.twb).toFixed(1)}°F`
                            : `${coords.twb.toFixed(1)}°C`}
                        </span>
                      </div>

                      {/* Tpr */}
                      <div className="bg-black/40 px-2 py-1 rounded border border-teal-500/20 flex justify-between items-center">
                        <span className="text-teal-400 font-bold text-[10.5px]">Tpr:</span>
                        <span className="text-white font-bold">
                          {coords.tdp !== undefined
                            ? units === 'IP'
                              ? `${UnitConvert.cToF(coords.tdp).toFixed(1)}°F`
                              : `${coords.tdp.toFixed(1)}°C`
                            : '--'}
                        </span>
                      </div>

                      {/* w / x */}
                      <div className="bg-black/40 px-2 py-1 rounded border border-sky-500/20 flex justify-between items-center">
                        <span className="text-sky-400 font-bold text-[10.5px]">
                          {chartType === 'carrier' ? 'w' : 'x'}:
                        </span>
                        <span className="text-white font-bold">
                          {units === 'IP'
                            ? `${(coords.w * 7000).toFixed(1)}gr`
                            : `${(coords.w * 1000).toFixed(2)}g`}
                        </span>
                      </div>

                      {/* h */}
                      <div className="bg-black/40 px-2 py-1 rounded border border-emerald-500/20 flex justify-between items-center">
                        <span className="text-emerald-400 font-bold text-[10.5px]">h:</span>
                        <span className="text-white font-bold">
                          {units === 'IP'
                            ? `${UnitConvert.kJkgToBtuLb(coords.h).toFixed(1)}`
                            : `${coords.h.toFixed(1)}`}
                          <span className="text-[9px] font-normal text-slate-400 ml-0.5">
                            {units === 'IP' ? 'BTU' : 'kJ'}
                          </span>
                        </span>
                      </div>

                      {/* v */}
                      <div className="bg-black/40 px-2 py-1 rounded border border-cyan-500/20 flex justify-between items-center col-span-2">
                        <span className="text-cyan-400 font-bold text-[10.5px]">v:</span>
                        <span className="text-white font-bold">
                          {units === 'IP'
                            ? `${((coords.v || 0) * 16.0185).toFixed(2)} ft³/lb`
                            : `${(coords.v || 0).toFixed(3)} m³/kg`}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="py-2 text-center text-slate-400 text-[11px] font-sans flex items-center justify-center gap-1.5">
                      <MousePointer className="w-3.5 h-3.5 text-cyan-400 animate-bounce" />
                      <span>Mueve el cursor sobre el gráfico para leer valores instantáneos</span>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* ======================================================== */}
            {/* SECCIÓN 2: PUNTO SELECCIONADO (VALORES Y EDICIÓN ±0.1)    */}
            {/* ======================================================== */}
            {viewMode === 'point' && (() => {
              if (!point) {
                return (
                  <div className="bg-slate-900/60 rounded-xl border border-amber-500/20 p-3 text-center space-y-2">
                    <p className="text-slate-300 text-[11px]">
                      Ningún punto seleccionado. Haz clic en un punto del diagrama o selecciónalo a continuación:
                    </p>
                    {allPoints.length > 0 ? (
                      <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                        {allPoints.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => onSelectPoint && onSelectPoint(p.id)}
                            className="px-2.5 py-1 rounded-lg bg-amber-400/10 hover:bg-amber-400/20 text-amber-300 border border-amber-400/30 text-xs font-mono font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                          >
                            <span
                              className="w-2 h-2 rounded-full"
                              style={{ backgroundColor: p.color }}
                            />
                            <span>{p.name}</span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[10px] text-slate-500">
                        Haz clic en el diagrama psicrométrico para insertar puntos.
                      </p>
                    )}
                  </div>
                );
              }

              return (
                <div className="space-y-2">
                  {/* Point Info & Linked status */}
                  <div className="flex items-center justify-between px-1 text-[10.5px]">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-full ring-2 ring-white/20"
                        style={{ backgroundColor: point.color }}
                      />
                      <span className="font-bold text-amber-300 font-mono">{point.name}</span>
                      <span className="text-[9.5px] text-emerald-400 font-mono">
                        (Enlazado en vivo · Modificación ±0.1)
                      </span>
                    </div>
                  </div>

                  {/* Pinned parameters banner */}
                  {point.fixedParams && point.fixedParams.length > 0 && (
                    <div className="bg-amber-500/15 border border-amber-400/40 rounded-lg px-2 py-1 flex items-center justify-between text-[10px] text-amber-200 font-mono">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Pin className="w-3 h-3 text-amber-400 fill-amber-400 shrink-0" />
                        <span className="truncate">
                          <strong>
                            {point.fixedParams.length}{' '}
                            {point.fixedParams.length === 1 ? 'parámetro fijado' : 'parámetros fijados'}:
                          </strong>{' '}
                          {point.fixedParams.map((k) => PARAM_LABELS_ES[k]?.short).join(' y ')}
                        </span>
                      </div>
                      {onClearFixedParams && (
                        <button
                          type="button"
                          onClick={() => onClearFixedParams(point.id)}
                          className="text-amber-300 hover:text-white underline text-[9.5px] cursor-pointer ml-1 shrink-0"
                        >
                          Desfijar
                        </button>
                      )}
                    </div>
                  )}

                  {/* 7 Core Psychrometric Properties Grid (Con incremento ±0.1) */}
                  <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
                    {/* 1. Tbs */}
                    <div
                      className={`flex justify-between items-center px-2 py-1.5 rounded-lg border transition-all ${
                        isFixed('tdb')
                          ? 'bg-amber-500/15 border-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.2)] ring-1 ring-amber-400/50'
                          : 'bg-black/50 border-amber-400/30'
                      }`}
                    >
                      <div className="flex items-center gap-1">
                        <span className="text-amber-400 font-bold">1. Tbs:</span>
                        {onToggleFixParam && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFixParam(point.id, 'tdb');
                            }}
                            className={`p-0.5 rounded transition-all cursor-pointer ${
                              isFixed('tdb')
                                ? 'text-amber-300 bg-amber-400/30'
                                : 'text-slate-500 hover:text-amber-300'
                            }`}
                            title={isFixed('tdb') ? 'Tbs fijado constante (clic para desfijar)' : 'Fijar Tbs constante'}
                          >
                            <Pin className={`w-2.5 h-2.5 ${isFixed('tdb') ? 'fill-amber-400 text-amber-400' : ''}`} />
                          </button>
                        )}
                      </div>
                      {editingParam === 'tdb' ? (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStep(-0.1);
                            }}
                            className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 active:scale-95"
                            title="Restar 0.1"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            step="0.1"
                            autoFocus
                            value={editVal}
                            onChange={(e) => setEditVal(e.target.value)}
                            onBlur={() => handleCommit('tdb', editVal)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleCommit('tdb', editVal);
                              if (e.key === 'Escape') setEditingParam(null);
                            }}
                            className="w-13 px-0.5 py-0 text-right bg-black border border-amber-400 rounded text-amber-300 text-[11px] font-bold outline-none"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStep(0.1);
                            }}
                            className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 active:scale-95"
                            title="Sumar 0.1"
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <span
                          onClick={() => {
                            if (onCommitParamValue) {
                              setEditingParam('tdb');
                              setEditVal(point.tdb.toFixed(1));
                            }
                          }}
                          className={`text-white font-bold ${
                            onCommitParamValue ? 'cursor-pointer hover:text-amber-300 hover:underline' : ''
                          }`}
                          title={onCommitParamValue ? 'Clic para editar numéricamente (incrementos de 0.1)' : undefined}
                        >
                          {units === 'IP' ? `${UnitConvert.cToF(point.tdb).toFixed(1)} °F` : `${point.tdb.toFixed(1)} °C`}
                        </span>
                      )}
                    </div>

                    {/* 2. HR */}
                    <div
                      className={`flex justify-between items-center px-2 py-1.5 rounded-lg border transition-all ${
                        isFixed('rh')
                          ? 'bg-rose-500/15 border-rose-400 shadow-[0_0_10px_rgba(244,63,94,0.2)] ring-1 ring-rose-400/50'
                          : 'bg-black/50 border-rose-400/40'
                      }`}
                    >
                      <div className="flex items-center gap-1">
                        <span className="text-rose-400 font-bold" title="Humedad Relativa (HR)">2. HR:</span>
                        {onToggleFixParam && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFixParam(point.id, 'rh');
                            }}
                            className={`p-0.5 rounded transition-all cursor-pointer ${
                              isFixed('rh')
                                ? 'text-rose-300 bg-rose-400/30'
                                : 'text-slate-500 hover:text-rose-300'
                            }`}
                            title={isFixed('rh') ? 'HR fijada constante (clic para desfijar)' : 'Fijar HR constante'}
                          >
                            <Pin className={`w-2.5 h-2.5 ${isFixed('rh') ? 'fill-rose-400 text-rose-400' : ''}`} />
                          </button>
                        )}
                      </div>
                      {editingParam === 'rh' ? (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStep(-0.1);
                            }}
                            className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 active:scale-95"
                            title="Restar 0.1"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            step="0.1"
                            min="1"
                            max="100"
                            autoFocus
                            value={editVal}
                            onChange={(e) => setEditVal(e.target.value)}
                            onBlur={() => handleCommit('rh', editVal)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleCommit('rh', editVal);
                              if (e.key === 'Escape') setEditingParam(null);
                            }}
                            className="w-13 px-0.5 py-0 text-right bg-black border border-rose-400 rounded text-rose-300 text-[11px] font-bold outline-none"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStep(0.1);
                            }}
                            className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 active:scale-95"
                            title="Sumar 0.1"
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <span
                          onClick={() => {
                            if (onCommitParamValue) {
                              setEditingParam('rh');
                              setEditVal(point.rh.toFixed(1));
                            }
                          }}
                          className={`text-rose-300 font-bold ${onCommitParamValue ? 'cursor-pointer hover:underline' : ''}`}
                          title={onCommitParamValue ? 'Clic para editar numéricamente (incrementos de 0.1)' : undefined}
                        >
                          {point.rh.toFixed(1)} %
                        </span>
                      )}
                    </div>

                    {/* 3. w (Humedad específica) */}
                    <div
                      className={`flex justify-between items-center px-2 py-1.5 rounded-lg border transition-all ${
                        isFixed('w')
                          ? 'bg-sky-500/15 border-sky-400 shadow-[0_0_10px_rgba(56,189,248,0.2)] ring-1 ring-sky-400/50'
                          : 'bg-black/50 border-sky-400/40'
                      }`}
                    >
                      <div className="flex items-center gap-1">
                        <span className="text-sky-400 font-bold">3. w:</span>
                        {onToggleFixParam && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFixParam(point.id, 'w');
                            }}
                            className={`p-0.5 rounded transition-all cursor-pointer ${
                              isFixed('w')
                                ? 'text-sky-300 bg-sky-400/30'
                                : 'text-slate-500 hover:text-sky-300'
                            }`}
                            title={isFixed('w') ? 'w fijada constante (clic para desfijar)' : 'Fijar w constante'}
                          >
                            <Pin className={`w-2.5 h-2.5 ${isFixed('w') ? 'fill-sky-400 text-sky-400' : ''}`} />
                          </button>
                        )}
                      </div>
                      {editingParam === 'w' ? (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStep(-0.1);
                            }}
                            className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 active:scale-95"
                            title="Restar 0.1"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            step="0.1"
                            autoFocus
                            value={editVal}
                            onChange={(e) => setEditVal(e.target.value)}
                            onBlur={() => handleCommit('w', (parseFloat(editVal) / 1000).toString())}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleCommit('w', (parseFloat(editVal) / 1000).toString());
                              if (e.key === 'Escape') setEditingParam(null);
                            }}
                            className="w-13 px-0.5 py-0 text-right bg-black border border-sky-400 rounded text-sky-300 text-[11px] font-bold outline-none"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStep(0.1);
                            }}
                            className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 active:scale-95"
                            title="Sumar 0.1"
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <span
                          onClick={() => {
                            if (onCommitParamValue) {
                              setEditingParam('w');
                              setEditVal((point.w * 1000).toFixed(1));
                            }
                          }}
                          className={`text-sky-300 font-bold ${onCommitParamValue ? 'cursor-pointer hover:underline' : ''}`}
                          title={onCommitParamValue ? 'Clic para editar numéricamente (incrementos de 0.1 g/kg)' : undefined}
                        >
                          {units === 'IP' ? `${(point.w * 7000).toFixed(1)} gr/lb` : `${(point.w * 1000).toFixed(2)} g/kg`}
                        </span>
                      )}
                    </div>

                    {/* 4. h (Entalpía específica) */}
                    <div
                      className={`flex justify-between items-center px-2 py-1.5 rounded-lg border transition-all ${
                        isFixed('h')
                          ? 'bg-emerald-500/15 border-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.2)] ring-1 ring-emerald-400/50'
                          : 'bg-black/50 border-emerald-400/40'
                      }`}
                    >
                      <div className="flex items-center gap-1">
                        <span className="text-emerald-400 font-bold">4. h:</span>
                        {onToggleFixParam && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFixParam(point.id, 'h');
                            }}
                            className={`p-0.5 rounded transition-all cursor-pointer ${
                              isFixed('h')
                                ? 'text-emerald-300 bg-emerald-400/30'
                                : 'text-slate-500 hover:text-emerald-300'
                            }`}
                            title={isFixed('h') ? 'h fijada constante (clic para desfijar)' : 'Fijar h constante'}
                          >
                            <Pin className={`w-2.5 h-2.5 ${isFixed('h') ? 'fill-emerald-400 text-emerald-400' : ''}`} />
                          </button>
                        )}
                      </div>
                      {editingParam === 'h' ? (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStep(-0.1);
                            }}
                            className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 active:scale-95"
                            title="Restar 0.1"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            step="0.1"
                            autoFocus
                            value={editVal}
                            onChange={(e) => setEditVal(e.target.value)}
                            onBlur={() => handleCommit('h', editVal)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleCommit('h', editVal);
                              if (e.key === 'Escape') setEditingParam(null);
                            }}
                            className="w-13 px-0.5 py-0 text-right bg-black border border-emerald-400 rounded text-emerald-300 text-[11px] font-bold outline-none"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStep(0.1);
                            }}
                            className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 active:scale-95"
                            title="Sumar 0.1"
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <span
                          onClick={() => {
                            if (onCommitParamValue) {
                              setEditingParam('h');
                              setEditVal(point.h.toFixed(1));
                            }
                          }}
                          className={`text-emerald-300 font-bold ${onCommitParamValue ? 'cursor-pointer hover:underline' : ''}`}
                          title={onCommitParamValue ? 'Clic para editar numéricamente (incrementos de 0.1 kJ/kg)' : undefined}
                        >
                          {units === 'IP' ? `${UnitConvert.kJkgToBtuLb(point.h).toFixed(1)} BTU/lb` : `${point.h.toFixed(1)} kJ/kg`}
                        </span>
                      )}
                    </div>

                    {/* 5. Tbh (Temperatura bulbo húmedo) */}
                    <div
                      className={`flex justify-between items-center px-2 py-1.5 rounded-lg border transition-all ${
                        isFixed('twb')
                          ? 'bg-purple-500/15 border-purple-400 shadow-[0_0_10px_rgba(192,132,252,0.2)] ring-1 ring-purple-400/50'
                          : 'bg-black/50 border-purple-400/40'
                      }`}
                    >
                      <div className="flex items-center gap-1">
                        <span className="text-purple-400 font-bold">5. Tbh:</span>
                        {onToggleFixParam && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFixParam(point.id, 'twb');
                            }}
                            className={`p-0.5 rounded transition-all cursor-pointer ${
                              isFixed('twb')
                                ? 'text-purple-300 bg-purple-400/30'
                                : 'text-slate-500 hover:text-purple-300'
                            }`}
                            title={isFixed('twb') ? 'Tbh fijada constante (clic para desfijar)' : 'Fijar Tbh constante'}
                          >
                            <Pin className={`w-2.5 h-2.5 ${isFixed('twb') ? 'fill-purple-400 text-purple-400' : ''}`} />
                          </button>
                        )}
                      </div>
                      {editingParam === 'twb' ? (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStep(-0.1);
                            }}
                            className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 active:scale-95"
                            title="Restar 0.1"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            step="0.1"
                            autoFocus
                            value={editVal}
                            onChange={(e) => setEditVal(e.target.value)}
                            onBlur={() => handleCommit('twb', editVal)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleCommit('twb', editVal);
                              if (e.key === 'Escape') setEditingParam(null);
                            }}
                            className="w-13 px-0.5 py-0 text-right bg-black border border-purple-400 rounded text-purple-300 text-[11px] font-bold outline-none"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStep(0.1);
                            }}
                            className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 active:scale-95"
                            title="Sumar 0.1"
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <span
                          onClick={() => {
                            if (onCommitParamValue) {
                              setEditingParam('twb');
                              setEditVal(point.twb.toFixed(1));
                            }
                          }}
                          className={`text-purple-300 font-bold ${onCommitParamValue ? 'cursor-pointer hover:underline' : ''}`}
                          title={onCommitParamValue ? 'Clic para editar numéricamente (incrementos de 0.1)' : undefined}
                        >
                          {units === 'IP' ? `${UnitConvert.cToF(point.twb).toFixed(1)} °F` : `${point.twb.toFixed(1)} °C`}
                        </span>
                      )}
                    </div>

                    {/* 6. Tpr (Punto de rocío) */}
                    <div
                      className={`flex justify-between items-center px-2 py-1.5 rounded-lg border transition-all ${
                        isFixed('tdp')
                          ? 'bg-teal-500/15 border-teal-400 shadow-[0_0_10px_rgba(45,212,191,0.2)] ring-1 ring-teal-400/50'
                          : 'bg-black/50 border-teal-400/40'
                      }`}
                    >
                      <div className="flex items-center gap-1">
                        <span className="text-teal-400 font-bold">6. Tpr:</span>
                        {onToggleFixParam && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFixParam(point.id, 'tdp');
                            }}
                            className={`p-0.5 rounded transition-all cursor-pointer ${
                              isFixed('tdp')
                                ? 'text-teal-300 bg-teal-400/30'
                                : 'text-slate-500 hover:text-teal-300'
                            }`}
                            title={isFixed('tdp') ? 'Tpr fijada constante (clic para desfijar)' : 'Fijar Tpr constante'}
                          >
                            <Pin className={`w-2.5 h-2.5 ${isFixed('tdp') ? 'fill-teal-400 text-teal-400' : ''}`} />
                          </button>
                        )}
                      </div>
                      {editingParam === 'tdp' ? (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStep(-0.1);
                            }}
                            className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 active:scale-95"
                            title="Restar 0.1"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            step="0.1"
                            autoFocus
                            value={editVal}
                            onChange={(e) => setEditVal(e.target.value)}
                            onBlur={() => handleCommit('tdp', editVal)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleCommit('tdp', editVal);
                              if (e.key === 'Escape') setEditingParam(null);
                            }}
                            className="w-13 px-0.5 py-0 text-right bg-black border border-teal-400 rounded text-teal-300 text-[11px] font-bold outline-none"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStep(0.1);
                            }}
                            className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 active:scale-95"
                            title="Sumar 0.1"
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <span
                          onClick={() => {
                            if (onCommitParamValue) {
                              setEditingParam('tdp');
                              setEditVal(point.tdp.toFixed(1));
                            }
                          }}
                          className={`text-teal-300 font-bold ${onCommitParamValue ? 'cursor-pointer hover:underline' : ''}`}
                          title={onCommitParamValue ? 'Clic para editar numéricamente (incrementos de 0.1)' : undefined}
                        >
                          {units === 'IP' ? `${UnitConvert.cToF(point.tdp).toFixed(1)} °F` : `${point.tdp.toFixed(1)} °C`}
                        </span>
                      )}
                    </div>

                    {/* 7. Volumen específico v y Densidad ρ */}
                    <div
                      className={`flex justify-between items-center px-2 py-1.5 rounded-lg border transition-all col-span-2 ${
                        isFixed('v')
                          ? 'bg-cyan-500/15 border-cyan-400 shadow-[0_0_10px_rgba(6,182,212,0.2)] ring-1 ring-cyan-400/50'
                          : 'bg-black/50 border-cyan-400/30'
                      }`}
                    >
                      <div className="flex items-center gap-1">
                        <span className="text-cyan-400 font-bold" title="Volumen específico (v)">7. v:</span>
                        {onToggleFixParam && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFixParam(point.id, 'v');
                            }}
                            className={`p-0.5 rounded transition-all cursor-pointer ${
                              isFixed('v')
                                ? 'text-cyan-300 bg-cyan-400/30'
                                : 'text-slate-500 hover:text-cyan-300'
                            }`}
                            title={isFixed('v') ? 'Volumen v fijado constante (clic para desfijar)' : 'Fijar Volumen v constante'}
                          >
                            <Pin className={`w-2.5 h-2.5 ${isFixed('v') ? 'fill-cyan-400 text-cyan-400' : ''}`} />
                          </button>
                        )}
                      </div>
                      {editingParam === 'v' ? (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStep(-0.1);
                            }}
                            className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 active:scale-95"
                            title="Restar 0.1"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            step="0.1"
                            autoFocus
                            value={editVal}
                            onChange={(e) => setEditVal(e.target.value)}
                            onBlur={() => handleCommit('v', editVal)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleCommit('v', editVal);
                              if (e.key === 'Escape') setEditingParam(null);
                            }}
                            className="w-16 px-0.5 py-0 text-right bg-black border border-cyan-400 rounded text-cyan-300 text-[11px] font-bold outline-none"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStep(0.1);
                            }}
                            className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 active:scale-95"
                            title="Sumar 0.1"
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <span
                          onClick={() => {
                            if (onCommitParamValue) {
                              setEditingParam('v');
                              setEditVal(point.v.toFixed(3));
                            }
                          }}
                          className={`text-white font-bold ${
                            onCommitParamValue ? 'cursor-pointer hover:text-cyan-300 hover:underline' : ''
                          }`}
                          title={onCommitParamValue ? 'Clic para editar numéricamente (incrementos de 0.1)' : undefined}
                        >
                          {units === 'IP'
                            ? `${(point.v * 16.0185).toFixed(2)} ft³/lb · ρ = ${(point.rho / 16.0185).toFixed(3)} lb/ft³`
                            : `${point.v.toFixed(3)} m³/kg · ρ = ${point.rho.toFixed(2)} kg/m³`}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Extended Technical Analytics (Shown in Maximized Mode) */}
                  {isMaximized && (
                    <div className="pt-2 border-t border-white/10 space-y-2 font-mono text-[11px] animate-fadeIn">
                      <div className="grid grid-cols-2 gap-1.5">
                        <div className="bg-white/5 p-2 rounded-lg border border-white/5">
                          <span className="text-slate-400 block text-[10px]">Presión de Vapor (Pv):</span>
                          <span className="text-white font-bold">{point.pv.toFixed(3)} kPa</span>
                        </div>
                        <div className="bg-white/5 p-2 rounded-lg border border-white/5">
                          <span className="text-slate-400 block text-[10px]">Presión Sat. (Pws):</span>
                          <span className="text-white font-bold">
                            {(point.pv / Math.max(0.01, point.rh / 100)).toFixed(3)} kPa
                          </span>
                        </div>
                      </div>

                      {/* Thermal Comfort Fanger audit preview */}
                      {fangerEstimate && (
                        <div className="bg-slate-900/80 p-2.5 rounded-lg border border-indigo-500/30 space-y-1">
                          <div className="flex justify-between items-center text-[10px] text-indigo-300 font-bold">
                            <span>Evaluación ISO 7730 / ASHRAE 55:</span>
                            <span
                              className={`px-1.5 py-0.2 rounded text-[9.5px] ${
                                fangerEstimate.category === 'Cat I'
                                  ? 'bg-purple-500/20 text-purple-300 border border-purple-500/40'
                                  : fangerEstimate.category === 'Cat II'
                                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                                  : fangerEstimate.category === 'Cat III'
                                  ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40'
                                  : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                              }`}
                            >
                              {fangerEstimate.category}
                            </span>
                          </div>
                          <div className="flex justify-between text-[10.5px]">
                            <span className="text-slate-400">Voto Medio Estimado (PMV):</span>
                            <strong className="text-amber-300">{fangerEstimate.pmv.toFixed(2)}</strong>
                          </div>
                          <div className="flex justify-between text-[10.5px]">
                            <span className="text-slate-400">Porcentaje Insatisfechos (PPD):</span>
                            <strong className="text-rose-300">{fangerEstimate.ppd.toFixed(1)} %</strong>
                          </div>
                          <div className="flex justify-between items-center text-[10.5px] pt-1 border-t border-white/5">
                            <span className="text-slate-400">Confort ASHRAE 55:</span>
                            <div className="flex items-center gap-1 font-sans">
                              <span
                                className={`px-1.5 py-0.2 rounded text-[9.5px] font-bold ${
                                  isAshraeSummer
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                    : 'bg-white/5 text-slate-500 border border-white/10'
                                }`}
                                title={isAshraeSummer ? 'Cumple ASHRAE 55 en Verano (0.5 clo)' : 'Fuera de zona verano'}
                              >
                                Verano {isAshraeSummer ? '✓' : '✗'}
                              </span>
                              <span
                                className={`px-1.5 py-0.2 rounded text-[9.5px] font-bold ${
                                  isAshraeWinter
                                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                    : 'bg-white/5 text-slate-500 border border-white/10'
                                }`}
                                title={isAshraeWinter ? 'Cumple ASHRAE 55 en Invierno (1.0 clo)' : 'Fuera de zona invierno'}
                              >
                                Invierno {isAshraeWinter ? '✓' : '✗'}
                              </span>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Point Airflow Parameter: Direct, always-enabled input with kg/s, m³/h, kg/h & presets */}
                  <div className="p-2.5 bg-slate-900/95 rounded-xl border border-amber-400/50 shadow-lg space-y-2 text-[10.5px]">
                    <div className="flex items-center justify-between gap-1 flex-wrap">
                      <div className="flex items-center gap-1.5 text-amber-300 font-bold">
                        <Wind className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                        <span>8. Caudal de Aire:</span>
                      </div>

                      {/* Selector de Unidades: kg/s, m³/h, kg/h */}
                      <div className="inline-flex rounded-md bg-black/70 p-0.5 border border-white/10 text-[9.5px]">
                        <button
                          type="button"
                          onClick={() => {
                            setFlowEditUnit('kgs');
                            const m = point.massFlow ?? 0.648;
                            handleFlowInputChange(Number(m.toFixed(3)).toString(), 'kgs');
                          }}
                          className={`px-2 py-0.5 rounded font-mono font-bold transition-all cursor-pointer ${
                            flowEditUnit === 'kgs'
                              ? 'bg-amber-400 text-black shadow'
                              : 'text-slate-400 hover:text-white'
                          }`}
                          title="Caudal másico en kg/s de aire seco (ej. m = 2 kg/s)"
                        >
                          kg/s
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFlowEditUnit('m3h');
                            const v = point.volumeFlow ?? 2000;
                            handleFlowInputChange(Math.round(v).toString(), 'm3h');
                          }}
                          className={`px-2 py-0.5 rounded font-mono font-bold transition-all cursor-pointer ${
                            flowEditUnit === 'm3h'
                              ? 'bg-cyan-400 text-black shadow'
                              : 'text-slate-400 hover:text-white'
                          }`}
                          title="Caudal volumétrico en m³/h"
                        >
                          m³/h
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFlowEditUnit('kgh');
                            const kh = (point.massFlow ?? 0.648) * 3600;
                            handleFlowInputChange(Math.round(kh).toString(), 'kgh');
                          }}
                          className={`px-2 py-0.5 rounded font-mono font-bold transition-all cursor-pointer ${
                            flowEditUnit === 'kgh'
                              ? 'bg-emerald-400 text-black shadow'
                              : 'text-slate-400 hover:text-white'
                          }`}
                          title="Caudal másico horario en kg/h de aire seco (ej. 2000 kg/h)"
                        >
                          kg/h
                        </button>
                      </div>
                    </div>

                    {/* Fila de Input Principal con Stepper */}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleStepFlow(-1)}
                        className="w-7 h-7 rounded bg-white/10 hover:bg-white/20 text-white font-bold flex items-center justify-center shrink-0 cursor-pointer text-sm active:scale-95 transition-all"
                        title={flowEditUnit === 'kgs' ? 'Restar 0.1 kg/s' : 'Restar 100'}
                      >
                        -
                      </button>

                      <div className="relative flex-1">
                        <input
                          type="number"
                          step={flowEditUnit === 'kgs' ? '0.05' : '50'}
                          min="0.001"
                          value={flowEditVal}
                          onChange={(e) => handleFlowInputChange(e.target.value)}
                          placeholder={flowEditUnit === 'kgs' ? 'Ej. 2.0' : flowEditUnit === 'm3h' ? 'Ej. 1200' : 'Ej. 2000'}
                          className="w-full bg-black/80 border border-amber-400/60 rounded-lg px-2.5 py-1 text-white font-mono text-xs font-bold focus:outline-none focus:ring-1 focus:ring-amber-400"
                        />
                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-amber-300/80 font-mono font-semibold pointer-events-none">
                          {flowEditUnit === 'kgs' ? 'kg/s' : flowEditUnit === 'm3h' ? 'm³/h' : 'kg/h'}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleStepFlow(1)}
                        className="w-7 h-7 rounded bg-white/10 hover:bg-white/20 text-white font-bold flex items-center justify-center shrink-0 cursor-pointer text-sm active:scale-95 transition-all"
                        title={flowEditUnit === 'kgs' ? 'Sumar 0.1 kg/s' : 'Sumar 100'}
                      >
                        +
                      </button>
                    </div>

                    {/* Botones de Presets Rápidos para Problemas de Oposiciones / Ingeniería */}
                    <div className="flex items-center gap-1 text-[9px] font-mono overflow-x-auto pb-0.5">
                      <span className="text-slate-400 shrink-0 font-sans">Valores típicos:</span>
                      <button
                        type="button"
                        onClick={() => {
                          setFlowEditUnit('kgs');
                          handleFlowInputChange('1', 'kgs');
                        }}
                        className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-amber-400/20 text-slate-300 hover:text-amber-200 border border-white/10 shrink-0 cursor-pointer"
                        title="1 kg/s"
                      >
                        1 kg/s
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFlowEditUnit('kgs');
                          handleFlowInputChange('2', 'kgs');
                        }}
                        className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-amber-400/20 text-slate-300 hover:text-amber-200 border border-white/10 shrink-0 cursor-pointer font-bold text-amber-300"
                        title="2 kg/s (Problema 1)"
                      >
                        2 kg/s
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFlowEditUnit('m3h');
                          handleFlowInputChange('800', 'm3h');
                        }}
                        className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-cyan-400/20 text-slate-300 hover:text-cyan-200 border border-white/10 shrink-0 cursor-pointer"
                        title="800 m³/h"
                      >
                        800 m³/h
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFlowEditUnit('m3h');
                          handleFlowInputChange('1200', 'm3h');
                        }}
                        className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-cyan-400/20 text-slate-300 hover:text-cyan-200 border border-white/10 shrink-0 cursor-pointer"
                        title="1200 m³/h (Problema 2)"
                      >
                        1200 m³/h
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFlowEditUnit('kgh');
                          handleFlowInputChange('2000', 'kgh');
                        }}
                        className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-emerald-400/20 text-slate-300 hover:text-emerald-200 border border-white/10 shrink-0 cursor-pointer"
                        title="2000 kg/h (Problema 4)"
                      >
                        2000 kg/h
                      </button>
                    </div>

                    {/* Conversión Bidireccional en Vivo */}
                    <div className="text-[10px] text-slate-400 flex items-center justify-between pt-1 border-t border-white/5 font-mono">
                      <span>v = {point.v.toFixed(3)} m³/kg</span>
                      <span className="text-amber-300 font-bold">
                        {flowEditUnit === 'kgs'
                          ? `m = ${(parseFloat(flowEditVal) || 0).toFixed(3)} kg/s ⇄ V ≈ ${(
                              (parseFloat(flowEditVal) || 0) *
                              3600 *
                              point.v
                            ).toFixed(0)} m³/h`
                          : flowEditUnit === 'm3h'
                          ? `V = ${(parseFloat(flowEditVal) || 0).toFixed(0)} m³/h ⇄ m ≈ ${(
                              (parseFloat(flowEditVal) || 0) /
                              (3600 * Math.max(0.1, point.v))
                            ).toFixed(3)} kg/s`
                          : `m = ${(parseFloat(flowEditVal) || 0).toFixed(0)} kg/h ⇄ ${(
                              (parseFloat(flowEditVal) || 0) / 3600
                            ).toFixed(3)} kg/s`}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </div>
    </div>
  );
};
