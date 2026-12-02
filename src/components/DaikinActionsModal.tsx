import React, { useState, useMemo } from 'react';
import {
  StatePoint,
  ProcessConnection,
  DaikinActionType,
  UnitSystem,
} from '../types/psychrometrics';
import {
  DAIKIN_ACTIONS_LIST,
  DaikinActionMetadata,
  DaikinActionResult,
  DaikinRealWorldExample,
  executeDaikinAction,
} from '../utils/daikinActionsEngine';
import { getWFromTdbRh, solveStatePoint } from '../utils/psychrolib';
import {
  X,
  Zap,
  ArrowRight,
  Flame,
  Snowflake,
  Droplets,
  Wind,
  Shuffle,
  Activity,
  Layers,
  Thermometer,
  Gauge,
  Percent,
  Check,
  Sparkles,
  Info,
  Maximize2,
  Sliders,
  Play,
  RotateCcw,
  BookOpen,
  Lightbulb,
  CheckCircle2,
  CheckCheck,
  Building,
  Search,
} from 'lucide-react';

export interface DaikinActionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  points: StatePoint[];
  pressure: number;
  units: UnitSystem;
  initialFromPointId?: string | null;
  initialAction?: DaikinActionType;
  onApplyAction: (result: DaikinActionResult) => void;
  onAddPointAtCoordinates?: (tdb: number, w: number) => void;
}

export const DaikinActionsModal: React.FC<DaikinActionsModalProps> = ({
  isOpen,
  onClose,
  points,
  pressure,
  units,
  initialFromPointId,
  initialAction = 'heating',
  onApplyAction,
  onAddPointAtCoordinates,
}) => {
  const [selectedActionId, setSelectedActionId] = useState<DaikinActionType>(initialAction);
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'thermal' | 'humidity' | 'advanced'>('all');
  const [searchFilter, setSearchFilter] = useState<string>('');

  // Real-world examples state
  const [activeExampleId, setActiveExampleId] = useState<string | null>(null);
  const [showAllExamplesCatalog, setShowAllExamplesCatalog] = useState<boolean>(false);
  const [catalogCategoryFilter, setCatalogCategoryFilter] = useState<'all' | 'thermal' | 'humidity' | 'advanced'>('all');
  const [catalogSearch, setCatalogSearch] = useState<string>('');
  const [exampleToast, setExampleToast] = useState<string | null>(null);

  // Selected Origin point
  const [fromPointId, setFromPointId] = useState<string>(() => {
    if (initialFromPointId && points.some((p) => p.id === initialFromPointId)) {
      return initialFromPointId;
    }
    return points[0]?.id || '';
  });

  // Secondary Point (for mixing)
  const [secondaryPointId, setSecondaryPointId] = useState<string>(() => {
    const available = points.filter((p) => p.id !== fromPointId);
    return available[0]?.id || '';
  });

  // Connection mode: generate new target point vs connect existing
  const [connectToExisting, setConnectToExisting] = useState<boolean>(false);
  const [existingTargetPointId, setExistingTargetPointId] = useState<string>(() => {
    const available = points.filter((p) => p.id !== fromPointId);
    return available[0]?.id || '';
  });

  // Custom point name
  const [customPointName, setCustomPointName] = useState<string>('');

  // Parameters per action
  const [actionParams, setActionParams] = useState<Record<string, any>>({
    // 1. Mixed air
    mixingRatio: 30, // %
    // 2. Heating
    deltaT: 10, // °C
    // 3. Heating capacity
    capacityKwHeating: 15, // kW
    // 4. Cooling capacity
    capacityKwCooling: 25, // kW
    shrCooling: 0.75,
    // 5. Condensate
    targetRhCondensate: 90,
    // 6. Connect
    // 7. Discharge
    pressurePa: 300,
    efficiencyFan: 0.65,
    // 8. Dehumidification
    targetWDehumid: 6.5, // g/kg
    dehumidMode: 'cooling', // 'cooling' | 'desiccant'
    // 9. Cool to saturation
    // 10. Bypass factor
    adp: 10.0,
    bypassFactor: 0.10,
    // 11. SHR
    shrTarget: 0.75,
    deltaTSupply: 10,
    // 12. Steam humidification
    targetWSteam: 10.0,
    // 13. Water humidification
    efficiencyWasher: 0.85,
    // 14. Cooling
    targetTdbCooling: 14.0,
    targetRhCooling: 90,
    // Global airflow override
    volumeFlow: 3000,
  });

  // Sync fromPointId if initialFromPointId changes
  React.useEffect(() => {
    if (initialFromPointId && points.some((p) => p.id === initialFromPointId)) {
      setFromPointId(initialFromPointId);
    }
  }, [initialFromPointId, points]);

  const currentActionMeta = DAIKIN_ACTIONS_LIST.find((a) => a.id === selectedActionId) || DAIKIN_ACTIONS_LIST[0];

  const fromPoint = points.find((p) => p.id === fromPointId) || points[0];
  const secondaryPoint = points.find((p) => p.id === secondaryPointId) || null;
  const existingTargetPoint = points.find((p) => p.id === existingTargetPointId) || null;

  // Fallback secondary stream when mixing and only 1 point exists in project
  const defaultSecondaryStream = useMemo(() => {
    return solveStatePoint(
      { mode: 'tdb_rh', tdb: 24.0, rh: 50.0 },
      pressure,
      {
        id: `pt-retorno-confort-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: 'Retorno Confort Oficinas (24°C, 50%)',
        color: '#10B981',
        volumeFlow: 2500,
      }
    );
  }, [pressure]);

  const effectiveSecondaryPoint = useMemo(() => {
    if (selectedActionId !== 'mixed_air') return null;
    if (secondaryPoint && secondaryPoint.id !== fromPoint?.id) return secondaryPoint;
    const candidate = points.find((p) => p.id !== fromPoint?.id);
    if (candidate) return candidate;
    return defaultSecondaryStream;
  }, [selectedActionId, secondaryPoint, fromPoint, points, defaultSecondaryStream]);

  // Filtered action list
  const filteredActions = DAIKIN_ACTIONS_LIST.filter((action) => {
    if (categoryFilter !== 'all' && action.category !== categoryFilter) {
      return false;
    }
    if (searchFilter.trim()) {
      const q = searchFilter.toLowerCase();
      return (
        action.label.toLowerCase().includes(q) ||
        action.description.toLowerCase().includes(q) ||
        action.formula.toLowerCase().includes(q)
      );
    }
    return true;
  });

  // Prepare engine parameter options for current action
  const currentOptionsParams: Record<string, any> = {};
  switch (selectedActionId) {
    case 'mixed_air':
      currentOptionsParams.mixingRatio = actionParams.mixingRatio;
      break;
    case 'heating':
      currentOptionsParams.deltaT = actionParams.deltaT;
      break;
    case 'heating_capacity':
      currentOptionsParams.capacityKw = actionParams.capacityKwHeating;
      break;
    case 'cooling_capacity':
      currentOptionsParams.capacityKw = actionParams.capacityKwCooling;
      currentOptionsParams.shr = actionParams.shrCooling;
      break;
    case 'condensate':
      currentOptionsParams.targetRh = actionParams.targetRhCondensate;
      break;
    case 'connect':
      break;
    case 'discharge':
      currentOptionsParams.pressurePa = actionParams.pressurePa;
      currentOptionsParams.efficiency = actionParams.efficiencyFan;
      break;
    case 'dehumidification':
      currentOptionsParams.targetW = actionParams.targetWDehumid;
      currentOptionsParams.mode = actionParams.dehumidMode;
      break;
    case 'cool_to_saturation':
      break;
    case 'bypass_factor':
      currentOptionsParams.adp = actionParams.adp;
      currentOptionsParams.bypassFactor = actionParams.bypassFactor;
      break;
    case 'sensible_heat_ratio':
      currentOptionsParams.shr = actionParams.shrTarget;
      currentOptionsParams.deltaT = actionParams.deltaTSupply;
      break;
    case 'steam_humidification':
      currentOptionsParams.targetW = actionParams.targetWSteam;
      break;
    case 'water_humidification':
      currentOptionsParams.efficiency = actionParams.efficiencyWasher;
      break;
    case 'cooling':
      currentOptionsParams.targetTdb = actionParams.targetTdbCooling;
      currentOptionsParams.targetRh = actionParams.targetRhCooling;
      break;
  }

  // Calculate live preview using engine
  let previewResult: DaikinActionResult | null = null;
  if (fromPoint) {
    try {
      previewResult = executeDaikinAction(selectedActionId, fromPoint, {
        toPoint: (connectToExisting || selectedActionId === 'connect') ? existingTargetPoint : null,
        secondaryPoint: selectedActionId === 'mixed_air' ? (effectiveSecondaryPoint || secondaryPoint) : null,
        params: currentOptionsParams,
        pressure,
        volumeFlow: actionParams.volumeFlow || fromPoint.volumeFlow || 3000,
        customName: customPointName.trim() ? customPointName.trim() : undefined,
      });
    } catch (err) {
      console.warn('Error computing Daikin action preview:', err);
    }
  }

  const handleApply = () => {
    if (!previewResult) return;
    onApplyAction(previewResult);
    onClose();
  };

  const handleLoadExample = (example: DaikinRealWorldExample, actionOverrideId?: DaikinActionType) => {
    if (actionOverrideId && actionOverrideId !== selectedActionId) {
      setSelectedActionId(actionOverrideId);
    }
    setActiveExampleId(example.id);
    setActionParams((prev) => ({
      ...prev,
      ...(example.params || {}),
    }));

    if (example.suggestedFromPoint) {
      const match = points.find(
        (p) =>
          Math.abs(p.tdb - example.suggestedFromPoint!.tdb) < 1.0 &&
          Math.abs(p.rh - example.suggestedFromPoint!.rh) < 5.0
      );
      if (match) {
        setFromPointId(match.id);
      }
    }

    if (example.suggestedSecondaryPoint) {
      const match2 = points.find(
        (p) =>
          p.id !== fromPointId &&
          Math.abs(p.tdb - example.suggestedSecondaryPoint!.tdb) < 1.5 &&
          Math.abs(p.rh - example.suggestedSecondaryPoint!.rh) < 5.0
      );
      if (match2) {
        setSecondaryPointId(match2.id);
      }
    }

    setCustomPointName(example.title.split('(')[0].trim());
    setConnectToExisting(false);
    setExampleToast(`Ejemplo cargado: ${example.title}`);
    setTimeout(() => setExampleToast(null), 3500);
  };

  const handleCreateSuggestedPoints = (example: DaikinRealWorldExample) => {
    if (!onAddPointAtCoordinates) return;
    if (example.suggestedFromPoint) {
      const w1 = getWFromTdbRh(example.suggestedFromPoint.tdb, example.suggestedFromPoint.rh, pressure);
      onAddPointAtCoordinates(example.suggestedFromPoint.tdb, w1);
    }
    if (example.suggestedSecondaryPoint) {
      const w2 = getWFromTdbRh(example.suggestedSecondaryPoint.tdb, example.suggestedSecondaryPoint.rh, pressure);
      setTimeout(() => {
        if (example.suggestedSecondaryPoint) {
          onAddPointAtCoordinates(example.suggestedSecondaryPoint.tdb, w2);
        }
      }, 30);
    }
    setExampleToast('Puntos sugeridos añadidos al diagrama');
    setTimeout(() => setExampleToast(null), 3500);
  };

  // Catalog filtered list across all actions
  const allCatalogExamples = useMemo(() => {
    const list: Array<{ action: DaikinActionMetadata; example: DaikinRealWorldExample }> = [];
    for (const action of DAIKIN_ACTIONS_LIST) {
      if (catalogCategoryFilter !== 'all' && action.category !== catalogCategoryFilter) {
        continue;
      }
      for (const ex of action.realWorldExamples || []) {
        if (catalogSearch.trim()) {
          const q = catalogSearch.toLowerCase();
          const match =
            action.label.toLowerCase().includes(q) ||
            ex.title.toLowerCase().includes(q) ||
            ex.application.toLowerCase().includes(q) ||
            ex.equipment.toLowerCase().includes(q) ||
            ex.badge.toLowerCase().includes(q) ||
            ex.description.toLowerCase().includes(q) ||
            ex.engineeringTip.toLowerCase().includes(q);
          if (!match) continue;
        }
        list.push({ action, example: ex });
      }
    }
    return list;
  }, [catalogCategoryFilter, catalogSearch]);

  const getActionCategoryBadge = (cat: string) => {
    switch (cat) {
      case 'thermal':
        return <span className="text-[10px] px-1.5 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/30">Cargas & Térmicas</span>;
      case 'humidity':
        return <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">Humedad & Condensados</span>;
      case 'advanced':
      default:
        return <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30">Psicrometría Avanzada</span>;
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md animate-in fade-in duration-150 select-none font-primary">
      <div className="relative w-full max-w-5xl max-h-[92vh] flex flex-col bg-[#0e0e12] border border-white/15 rounded-2xl shadow-2xl overflow-hidden">
        
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-[#14141a] border-b border-white/10">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-cyan-600 to-amber-500 flex items-center justify-center shadow-md">
              <Zap className="w-4 h-4 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm sm:text-base font-bold text-white tracking-tight">
                  Acciones Psicrométricas entre Puntos
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                  Norma RITE / ASHRAE
                </span>
                <span className="px-1.5 py-0.5 rounded text-[9px] font-mono text-slate-400 bg-white/5 border border-white/10">
                  14 Módulos
                </span>
              </div>
              <p className="text-[11px] text-slate-400 font-secondary mt-0.5">
                Cálculo modular de transformaciones psicrométricas, balances térmicos, condensados y modelos de batería
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAllExamplesCatalog(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-amber-300 hover:text-amber-200 text-xs font-semibold shadow-sm transition-all cursor-pointer"
              title="Explorar catálogo de ejemplos reales de ingeniería psicrométrica"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Guía de Ejemplos Reales</span>
              <span className="sm:hidden">Ejemplos</span>
              <span className="px-1.5 py-0.2 rounded-full bg-amber-400/20 text-[10px] font-mono text-amber-200">
                25+
              </span>
            </button>

            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              title="Cerrar ventana"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Floating Toast Notification */}
        {exampleToast && (
          <div className="absolute top-16 right-6 z-50 px-3.5 py-2 rounded-xl bg-emerald-950/90 border border-emerald-500/40 text-emerald-200 text-xs font-medium shadow-2xl flex items-center gap-2 animate-in fade-in slide-in-from-top-2">
            <CheckCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{exampleToast}</span>
          </div>
        )}

        {/* Body 2-Column Split: Left Action Selector (Modular List), Right Config & Preview */}
        <div className="flex-1 overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-0">
          
          {/* Left Column: 14 Modular Actions List (cols 1..5) */}
          <div className="lg:col-span-5 border-r border-white/10 flex flex-col bg-[#111116] overflow-hidden">
            {/* Filter Tabs */}
            <div className="p-3 border-b border-white/10 space-y-2 bg-[#131318]">
              <div className="flex items-center gap-1 overflow-x-auto pb-1 text-xs">
                <button
                  onClick={() => setCategoryFilter('all')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    categoryFilter === 'all'
                      ? 'bg-amber-400 text-black shadow-sm'
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  Todas (14)
                </button>
                <button
                  onClick={() => setCategoryFilter('thermal')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    categoryFilter === 'thermal'
                      ? 'bg-orange-500 text-white shadow-sm'
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  Térmicas (4)
                </button>
                <button
                  onClick={() => setCategoryFilter('humidity')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    categoryFilter === 'humidity'
                      ? 'bg-cyan-500 text-black shadow-sm'
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  Humedad (4)
                </button>
                <button
                  onClick={() => setCategoryFilter('advanced')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    categoryFilter === 'advanced'
                      ? 'bg-purple-500 text-white shadow-sm'
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  Avanzada (6)
                </button>
              </div>

              <input
                type="text"
                placeholder="Buscar acción por nombre o fórmula..."
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400/60 font-mono"
              />
            </div>

            {/* List of 14 actions */}
            <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5 scrollbar-thin">
              {filteredActions.map((action) => {
                const isSelected = selectedActionId === action.id;
                return (
                  <button
                    key={action.id}
                    onClick={() => setSelectedActionId(action.id)}
                    className={`w-full text-left p-2.5 rounded-xl border transition-all cursor-pointer flex flex-col gap-1 ${
                      isSelected
                        ? 'bg-white/10 border-amber-400 shadow-md ring-1 ring-amber-400/50'
                        : 'bg-white/[0.02] border-white/5 hover:bg-white/[0.06] hover:border-white/15'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-3 h-3 rounded-full shrink-0 shadow-sm"
                          style={{ backgroundColor: action.color }}
                        />
                        <span className={`text-xs font-bold ${isSelected ? 'text-white' : 'text-slate-200'}`}>
                          {action.label}
                        </span>
                      </div>
                      {getActionCategoryBadge(action.category)}
                    </div>

                    <p className="text-[11px] text-slate-400 line-clamp-2 leading-relaxed">
                      {action.description}
                    </p>

                    <div className="mt-0.5 text-[10px] font-mono text-slate-500 truncate bg-black/30 px-2 py-0.5 rounded border border-white/5">
                      {action.formula}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Column: Parameters Config & Live Simulation (cols 6..12) */}
          <div className="lg:col-span-7 flex flex-col bg-[#0c0c10] overflow-y-auto p-4 sm:p-5 space-y-4">
            
            {/* Action Title Card (Ventana contenedora de la acción) */}
            <div
              className="shrink-0 min-h-fit p-4 rounded-2xl border flex flex-col gap-3 relative shadow-lg transition-all"
              style={{
                background: `linear-gradient(135deg, ${currentActionMeta.badgeBg || 'rgba(249, 115, 22, 0.2)'} 0%, rgba(14, 14, 18, 0.95) 100%)`,
                borderColor: currentActionMeta.badgeBorder || 'rgba(249, 115, 22, 0.5)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-3.5 h-3.5 rounded-full shrink-0 ring-2 ring-white/25 shadow-sm"
                    style={{ backgroundColor: currentActionMeta.color }}
                  />
                  <h3 className="text-sm sm:text-base font-bold text-white tracking-wide truncate">
                    {currentActionMeta.label}
                  </h3>
                  <span className="text-[10.5px] font-mono px-2 py-0.5 rounded-full bg-black/50 text-slate-300 border border-white/15 shrink-0">
                    {currentActionMeta.categoryLabel}
                  </span>
                </div>
                <span className="text-[10px] font-bold px-2.5 py-1 rounded-md bg-black/60 text-amber-300 border border-amber-400/30 font-mono shadow-sm shrink-0">
                  Climatización UTA
                </span>
              </div>

              <p className="text-xs sm:text-[13px] text-slate-200 leading-relaxed font-secondary">
                {currentActionMeta.description}
              </p>

              <div className="text-xs font-mono text-cyan-200 bg-black/60 px-3 py-2 rounded-xl border border-white/15 flex flex-wrap items-center gap-2 shadow-inner">
                <span className="px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-300 font-bold text-[10.5px] border border-amber-400/30">
                  Formulación de Cálculo:
                </span>
                <span className="text-white/95">{currentActionMeta.formula}</span>
              </div>
            </div>

            {/* Casos Reales de Ingeniería para este Proceso Psicrométrico */}
            {currentActionMeta.realWorldExamples && currentActionMeta.realWorldExamples.length > 0 && (
              <div className="shrink-0 p-4 rounded-xl bg-slate-900/90 border border-amber-400/25 space-y-3 shadow-md">
                <div className="flex items-center justify-between border-b border-white/10 pb-2">
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-amber-400" />
                    <span className="text-xs font-bold text-white tracking-wide uppercase">
                      Casos Reales & Ejemplos de Ingeniería ({currentActionMeta.realWorldExamples.length})
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-amber-300 bg-amber-400/10 px-2 py-0.5 rounded border border-amber-400/20">
                    Normativas RITE · ASHRAE · UNE
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2.5">
                  {currentActionMeta.realWorldExamples.map((ex) => {
                    const isExampleActive = activeExampleId === ex.id;
                    return (
                      <div
                        key={ex.id}
                        className={`p-3 rounded-xl border transition-all ${
                          isExampleActive
                            ? 'bg-amber-950/20 border-amber-400/60 ring-1 ring-amber-400/30'
                            : 'bg-black/40 border-white/10 hover:border-white/20'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-0.5 flex-1 min-w-[200px]">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-white flex items-center gap-1.5">
                                {isExampleActive && (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                )}
                                {ex.title}
                              </span>
                              <span className="text-[9.5px] font-mono px-2 py-0.5 rounded-full bg-cyan-950/60 text-cyan-300 border border-cyan-500/30">
                                {ex.badge}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-300">
                              <strong className="text-slate-400 font-normal">Aplicación: </strong>
                              {ex.application}
                            </p>
                            <p className="text-[10.5px] text-slate-400">
                              <strong className="text-slate-500 font-normal">Equipo: </strong>
                              {ex.equipment}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleLoadExample(ex)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-sm ${
                                isExampleActive
                                  ? 'bg-emerald-500 text-black shadow-emerald-500/20'
                                  : 'bg-amber-400 text-black hover:bg-amber-300'
                              }`}
                            >
                              <Zap className="w-3.5 h-3.5 fill-black" />
                              <span>{isExampleActive ? '✓ Caso Activo' : 'Cargar en Simulador'}</span>
                            </button>
                            {ex.suggestedFromPoint && onAddPointAtCoordinates && (
                              <button
                                type="button"
                                onClick={() => handleCreateSuggestedPoints(ex)}
                                title="Crear los puntos sugeridos (ej. Tbs/HR inicial) directamente en el diagrama"
                                className="px-2.5 py-1.5 rounded-lg text-[10.5px] font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 transition-colors cursor-pointer"
                              >
                                + Puntos sugeridos
                              </button>
                            )}
                          </div>
                        </div>

                        <p className="text-[11px] text-slate-300/90 leading-relaxed mt-2 pt-2 border-t border-white/5 font-secondary">
                          {ex.description}
                        </p>

                        {/* Engineering Tip Callout */}
                        {ex.engineeringTip && (
                          <div className="mt-2 text-[10.5px] text-amber-200/90 bg-amber-500/10 p-2 rounded-lg border border-amber-500/20 flex items-start gap-1.5">
                            <Lightbulb className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                            <span>
                              <strong>Tip de Ingeniería: </strong>
                              {ex.engineeringTip}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Point Selection Section */}
            <div className="shrink-0 p-4 rounded-xl bg-white/[0.03] border border-white/10 space-y-3 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                  <Thermometer className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Punto de Origen</span>
                </span>

                {/* Mode toggle: Connect to existing vs Generate point */}
                {selectedActionId !== 'mixed_air' && (
                  <div className="flex items-center gap-1 bg-black/40 p-0.5 rounded-lg border border-white/10 text-[10.5px]">
                    <button
                      type="button"
                      onClick={() => setConnectToExisting(false)}
                      className={`px-2 py-0.5 rounded font-medium transition-colors cursor-pointer ${
                        !connectToExisting
                          ? 'bg-amber-400 text-black font-bold'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Calcular y crear nuevo punto
                    </button>
                    <button
                      type="button"
                      onClick={() => setConnectToExisting(true)}
                      className={`px-2 py-0.5 rounded font-medium transition-colors cursor-pointer ${
                        connectToExisting
                          ? 'bg-cyan-500 text-black font-bold'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Conectar a punto existente
                    </button>
                  </div>
                )}
              </div>

              {/* Origin Point Select */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-slate-400 mb-1 block">
                    Punto de partida (Corriente inicial):
                  </label>
                  <select
                    value={fromPointId}
                    onChange={(e) => setFromPointId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-black/60 border border-white/15 text-xs text-white focus:outline-none focus:border-amber-400 font-mono"
                  >
                    {points.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.tdb.toFixed(1)}°C, {p.rh.toFixed(0)}% HR, {(p.w * 1000).toFixed(1)} g/kg)
                      </option>
                    ))}
                  </select>
                </div>

                {/* Secondary point for mixed_air */}
                {selectedActionId === 'mixed_air' && (
                  <div>
                    <label className="text-[11px] text-slate-400 mb-1 block">
                      Segunda corriente a mezclar:
                    </label>
                    <select
                      value={secondaryPointId}
                      onChange={(e) => setSecondaryPointId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-black/60 border border-white/15 text-xs text-white focus:outline-none focus:border-amber-400 font-mono"
                    >
                      {points
                        .filter((p) => p.id !== fromPointId)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.tdb.toFixed(1)}°C, {p.rh.toFixed(0)}% HR, {(p.w * 1000).toFixed(1)} g/kg)
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                {/* Existing target point if connectToExisting or connect */}
                {(connectToExisting || selectedActionId === 'connect') && (
                  <div>
                    <label className="text-[11px] text-slate-400 mb-1 block">
                      Punto destino existente:
                    </label>
                    <select
                      value={existingTargetPointId}
                      onChange={(e) => setExistingTargetPointId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-black/60 border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400 font-mono"
                    >
                      {points
                        .filter((p) => p.id !== fromPointId)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.tdb.toFixed(1)}°C, {p.rh.toFixed(0)}% HR, {(p.w * 1000).toFixed(1)} g/kg)
                          </option>
                        ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Point name customization */}
              {!connectToExisting && selectedActionId !== 'connect' && (
                <div>
                  <label className="text-[11px] text-slate-400 mb-1 block">
                    Nombre del punto resultante (opcional):
                  </label>
                  <input
                    type="text"
                    placeholder={`Ej: ${currentActionMeta.label} (${previewResult?.toPoint.tdb.toFixed(1) || ''}°C)`}
                    value={customPointName}
                    onChange={(e) => setCustomPointName(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg bg-black/50 border border-white/15 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400 font-mono"
                  />
                </div>
              )}
            </div>

            {/* Modular Action-Specific Parameter Controls */}
            <div className="shrink-0 p-4 rounded-xl bg-white/[0.03] border border-white/10 space-y-3 shadow-sm">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <span className="text-xs font-bold text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5 text-amber-400" />
                  <span>Parámetros del Proceso Psicrométrico</span>
                </span>
                <span className="text-[10.5px] font-mono text-slate-400">
                  Caudal: {actionParams.volumeFlow || 3000} m³/h
                </span>
              </div>

              {/* 1. Aire Mezclado */}
              {selectedActionId === 'mixed_air' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">
                      Proporción Corriente 1 ({fromPoint?.name}):
                    </span>
                    <span className="font-mono font-bold text-amber-400 text-sm">
                      {actionParams.mixingRatio}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    value={actionParams.mixingRatio}
                    onChange={(e) =>
                      setActionParams((prev) => ({
                        ...prev,
                        mixingRatio: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-amber-400"
                  />
                  {/* Proportional visual split */}
                  <div className="w-full h-3 rounded-full overflow-hidden flex bg-slate-800 border border-white/10">
                    <div
                      className="bg-amber-400 h-full transition-all"
                      style={{ width: `${actionParams.mixingRatio}%` }}
                      title={`${fromPoint?.name}: ${actionParams.mixingRatio}%`}
                    />
                    <div
                      className="bg-cyan-500 h-full transition-all"
                      style={{ width: `${100 - actionParams.mixingRatio}%` }}
                      title={`${secondaryPoint?.name}: ${100 - actionParams.mixingRatio}%`}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span>{fromPoint?.name}: {actionParams.mixingRatio}%</span>
                    <span>{secondaryPoint?.name || 'P2'}: {100 - actionParams.mixingRatio}%</span>
                  </div>
                  <div className="flex gap-2">
                    {[15, 30, 50, 70, 85].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setActionParams((prev) => ({ ...prev, mixingRatio: pct }))}
                        className="px-2 py-1 rounded bg-black/40 hover:bg-white/10 text-[10px] font-mono text-slate-300 border border-white/10 cursor-pointer"
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 2. Calefacción */}
              {selectedActionId === 'heating' && (
                <div className="space-y-3.5 p-3.5 rounded-xl bg-orange-950/20 border border-orange-500/30">
                  <div className="flex items-center justify-between border-b border-orange-500/20 pb-2">
                    <div className="flex items-center gap-2">
                      <Flame className="w-4 h-4 text-orange-400" />
                      <span className="text-xs font-bold text-orange-200 uppercase tracking-wide">
                        Batería de Calefacción Sensible (w = cte)
                      </span>
                    </div>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/40">
                      Q = m·Cp·ΔT
                    </span>
                  </div>

                  {/* Salto Térmico Slider & Direct Input */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-medium">Salto Térmico sensible (ΔT):</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="0.5"
                          max="45"
                          step="0.5"
                          value={actionParams.deltaT}
                          onChange={(e) =>
                            setActionParams((prev) => ({
                              ...prev,
                              deltaT: Math.max(0.5, Math.min(45, Number(e.target.value) || 0.5)),
                            }))
                          }
                          className="w-16 px-1.5 py-0.5 rounded bg-black/60 border border-orange-400/40 text-right font-mono font-bold text-orange-400 text-sm focus:outline-none focus:border-orange-400"
                        />
                        <span className="text-xs font-mono text-orange-300">°C</span>
                      </div>
                    </div>
                    <input
                      type="range"
                      min="1"
                      max="35"
                      step="0.5"
                      value={actionParams.deltaT}
                      onChange={(e) =>
                        setActionParams((prev) => ({
                          ...prev,
                          deltaT: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-orange-400 h-2 bg-slate-800 rounded-lg cursor-pointer"
                    />
                  </div>

                  {/* Preset quick buttons */}
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { dt: 5, label: '+5°C (Templado)' },
                      { dt: 10, label: '+10°C (Estándar)' },
                      { dt: 14, label: '+14°C (Anti-hielo)' },
                      { dt: 20, label: '+20°C' },
                      { dt: 25, label: '+25°C' },
                    ].map((p) => (
                      <button
                        key={p.dt}
                        type="button"
                        onClick={() => setActionParams((prev) => ({ ...prev, deltaT: p.dt }))}
                        className={`px-2 py-1 rounded text-[10px] font-mono border transition-all cursor-pointer ${
                          actionParams.deltaT === p.dt
                            ? 'bg-orange-500 text-black font-bold border-orange-400 shadow-sm'
                            : 'bg-black/50 hover:bg-orange-950/40 text-slate-300 border-white/10 hover:border-orange-500/40'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  {/* Live Process Conditions Card */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono text-center">
                    <div className="p-2 rounded-lg bg-black/40 border border-white/10">
                      <div className="text-[10px] text-slate-400">Entrada (Tbs₁)</div>
                      <div className="text-xs font-bold text-slate-200 mt-0.5">
                        {fromPoint ? fromPoint.tdb.toFixed(1) : '20.0'} °C
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-black/40 border border-white/10">
                      <div className="text-[10px] text-orange-400">Salto (+ΔT)</div>
                      <div className="text-xs font-bold text-orange-300 mt-0.5">
                        +{actionParams.deltaT.toFixed(1)} °C
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-black/40 border border-orange-500/30 bg-orange-950/30">
                      <div className="text-[10px] text-orange-300">Salida (Tbs₂)</div>
                      <div className="text-xs font-bold text-orange-200 mt-0.5">
                        {fromPoint ? (fromPoint.tdb + actionParams.deltaT).toFixed(1) : (20 + actionParams.deltaT).toFixed(1)} °C
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-black/40 border border-white/10">
                      <div className="text-[10px] text-slate-400">Potencia Est.</div>
                      <div className="text-xs font-bold text-amber-300 mt-0.5">
                        {((((actionParams.volumeFlow || fromPoint?.volumeFlow || 3000) * 1.204) / 3600) * 1.006 * actionParams.deltaT).toFixed(1)} kW
                      </div>
                    </div>
                  </div>
                  <div className="text-[10.5px] text-slate-400 flex items-center justify-between px-1">
                    <span>Humedad absoluta: <strong className="text-slate-200 font-mono">{fromPoint ? (fromPoint.w * 1000).toFixed(2) : '8.50'} g/kg (constante)</strong></span>
                    <span className="text-emerald-400">Sin consumo de agua / Sin condensación</span>
                  </div>
                </div>
              )}

              {/* 3. Capacidad calefacción */}
              {selectedActionId === 'heating_capacity' && (
                <div className="space-y-3.5 p-3.5 rounded-xl bg-orange-950/20 border border-orange-500/30">
                  <div className="flex items-center justify-between border-b border-orange-500/20 pb-2">
                    <div className="flex items-center gap-2">
                      <Flame className="w-4 h-4 text-orange-400" />
                      <span className="text-xs font-bold text-orange-200 uppercase tracking-wide">
                        Potencia Térmica Aportada (kW)
                      </span>
                    </div>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/40">
                      {(actionParams.capacityKwHeating * 859.845).toFixed(0)} kcal/h
                    </span>
                  </div>

                  {/* Potencia Slider & Direct Input */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-medium">Potencia de la Batería:</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="1"
                          max="200"
                          step="1"
                          value={actionParams.capacityKwHeating}
                          onChange={(e) =>
                            setActionParams((prev) => ({
                              ...prev,
                              capacityKwHeating: Math.max(1, Math.min(250, Number(e.target.value) || 1)),
                            }))
                          }
                          className="w-16 px-1.5 py-0.5 rounded bg-black/60 border border-orange-400/40 text-right font-mono font-bold text-orange-400 text-sm focus:outline-none focus:border-orange-400"
                        />
                        <span className="text-xs font-mono text-orange-300">kW</span>
                      </div>
                    </div>
                    <input
                      type="range"
                      min="2"
                      max="150"
                      step="1"
                      value={actionParams.capacityKwHeating}
                      onChange={(e) =>
                        setActionParams((prev) => ({
                          ...prev,
                          capacityKwHeating: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-orange-400 h-2 bg-slate-800 rounded-lg cursor-pointer"
                    />
                  </div>

                  {/* Preset quick buttons */}
                  <div className="flex flex-wrap gap-1.5">
                    {[5, 15, 30, 50, 75, 100].map((kw) => (
                      <button
                        key={kw}
                        type="button"
                        onClick={() => setActionParams((prev) => ({ ...prev, capacityKwHeating: kw }))}
                        className={`px-2 py-1 rounded text-[10px] font-mono border transition-all cursor-pointer ${
                          actionParams.capacityKwHeating === kw
                            ? 'bg-orange-500 text-black font-bold border-orange-400 shadow-sm'
                            : 'bg-black/50 hover:bg-orange-950/40 text-slate-300 border-white/10 hover:border-orange-500/40'
                        }`}
                      >
                        {kw} kW
                      </button>
                    ))}
                  </div>

                  {/* Calculated metrics */}
                  {(() => {
                    const flow = actionParams.volumeFlow || fromPoint?.volumeFlow || 3000;
                    const mDot = (flow * 1.204) / 3600;
                    const calcDeltaT = actionParams.capacityKwHeating / (mDot * 1.006);
                    const calcOutT = (fromPoint ? fromPoint.tdb : 20) + calcDeltaT;
                    const waterFlowLh = (actionParams.capacityKwHeating * 3600) / (4.186 * 10);
                    return (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono text-center">
                        <div className="p-2 rounded-lg bg-black/40 border border-white/10">
                          <div className="text-[10px] text-slate-400">Salto Térmico</div>
                          <div className="text-xs font-bold text-orange-300 mt-0.5">
                            +{calcDeltaT.toFixed(1)} °C
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-black/40 border border-orange-500/30 bg-orange-950/30">
                          <div className="text-[10px] text-orange-300">Temp. Salida</div>
                          <div className="text-xs font-bold text-orange-200 mt-0.5">
                            {calcOutT.toFixed(1)} °C
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-black/40 border border-white/10">
                          <div className="text-[10px] text-slate-400">Caudal Agua (ΔT=10)</div>
                          <div className="text-xs font-bold text-cyan-300 mt-0.5">
                            {waterFlowLh.toFixed(0)} L/h
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-black/40 border border-white/10">
                          <div className="text-[10px] text-slate-400">Caudal Aire</div>
                          <div className="text-xs font-bold text-slate-200 mt-0.5">
                            {flow} m³/h
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* 4. Capacidad refrigeración */}
              {selectedActionId === 'cooling_capacity' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Potencia Frigorífica Total:</span>
                    <span className="font-mono font-bold text-sky-400 text-sm">
                      {actionParams.capacityKwCooling} kW ({(actionParams.capacityKwCooling / 3.51685).toFixed(2)} TR)
                    </span>
                  </div>
                  <input
                    type="range"
                    min="5"
                    max="200"
                    step="1"
                    value={actionParams.capacityKwCooling}
                    onChange={(e) =>
                      setActionParams((prev) => ({
                        ...prev,
                        capacityKwCooling: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-sky-400"
                  />

                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="text-slate-300">Factor de Calor Sensible (SHR):</span>
                    <span className="font-mono font-bold text-purple-400 text-sm">
                      {actionParams.shrCooling.toFixed(2)} ({((1 - actionParams.shrCooling) * 100).toFixed(0)}% Latente)
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.4"
                    max="0.95"
                    step="0.05"
                    value={actionParams.shrCooling}
                    onChange={(e) =>
                      setActionParams((prev) => ({
                        ...prev,
                        shrCooling: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-purple-400"
                  />
                </div>
              )}

              {/* 5. Condensado */}
              {selectedActionId === 'condensate' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Humedad Relativa en la Batería:</span>
                    <span className="font-mono font-bold text-cyan-400 text-sm">
                      {actionParams.targetRhCondensate}% HR
                    </span>
                  </div>
                  <input
                    type="range"
                    min="80"
                    max="98"
                    step="1"
                    value={actionParams.targetRhCondensate}
                    onChange={(e) =>
                      setActionParams((prev) => ({
                        ...prev,
                        targetRhCondensate: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-cyan-400"
                  />
                  <p className="text-[11px] text-slate-400">
                    Calcula los litros/hora y litros/día evacuados por la bandeja de condensados del climatizador / UTA.
                  </p>
                </div>
              )}

              {/* 6. Conectar */}
              {selectedActionId === 'connect' && (
                <p className="text-xs text-slate-300 leading-relaxed">
                  Conexión directa entre el punto de origen y el punto destino. Traza el vector de transformación y calcula el balance psicrométrico completo.
                </p>
              )}

              {/* 7. Descarga */}
              {selectedActionId === 'discharge' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Presión Estática del Ventilador (ΔP):</span>
                    <span className="font-mono font-bold text-amber-400 text-sm">
                      {actionParams.pressurePa} Pa
                    </span>
                  </div>
                  <input
                    type="range"
                    min="100"
                    max="1000"
                    step="25"
                    value={actionParams.pressurePa}
                    onChange={(e) =>
                      setActionParams((prev) => ({
                        ...prev,
                        pressurePa: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-amber-400"
                  />

                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="text-slate-300">Rendimiento Ventilador + Motor (η):</span>
                    <span className="font-mono font-bold text-emerald-400 text-sm">
                      {(actionParams.efficiencyFan * 100).toFixed(0)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.45"
                    max="0.85"
                    step="0.05"
                    value={actionParams.efficiencyFan}
                    onChange={(e) =>
                      setActionParams((prev) => ({
                        ...prev,
                        efficiencyFan: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-emerald-400"
                  />
                </div>
              )}

              {/* 8. Deshumidificación */}
              {selectedActionId === 'dehumidification' && (
                <div className="space-y-3">
                  <div className="flex gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setActionParams((prev) => ({ ...prev, dehumidMode: 'cooling' }))}
                      className={`flex-1 py-1.5 rounded-lg border font-semibold transition-colors cursor-pointer ${
                        actionParams.dehumidMode === 'cooling'
                          ? 'bg-indigo-600 text-white border-indigo-500'
                          : 'bg-black/40 text-slate-400 border-white/10'
                      }`}
                    >
                      Batería Fría (Condensación)
                    </button>
                    <button
                      type="button"
                      onClick={() => setActionParams((prev) => ({ ...prev, dehumidMode: 'desiccant' }))}
                      className={`flex-1 py-1.5 rounded-lg border font-semibold transition-colors cursor-pointer ${
                        actionParams.dehumidMode === 'desiccant'
                          ? 'bg-purple-600 text-white border-purple-500'
                          : 'bg-black/40 text-slate-400 border-white/10'
                      }`}
                    >
                      Rotor Desecante (h=cte)
                    </button>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Humedad Específica Final (w):</span>
                    <span className="font-mono font-bold text-indigo-400 text-sm">
                      {actionParams.targetWDehumid} g/kg
                    </span>
                  </div>
                  <input
                    type="range"
                    min="3.0"
                    max={Math.max(4.0, (fromPoint ? fromPoint.w * 1000 - 0.5 : 10)).toFixed(1)}
                    step="0.2"
                    value={actionParams.targetWDehumid}
                    onChange={(e) =>
                      setActionParams((prev) => ({
                        ...prev,
                        targetWDehumid: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-indigo-400"
                  />
                </div>
              )}

              {/* 9. Enfriar hasta la saturación */}
              {selectedActionId === 'cool_to_saturation' && (
                <p className="text-xs text-slate-300 leading-relaxed">
                  Enfriamiento sensible puro a humedad absoluta constante (w = cte) hasta la curva de saturación (100% HR). La temperatura de salida coincidirá exactamente con el Punto de Rocío ({fromPoint?.tdp.toFixed(1)}°C).
                </p>
              )}

              {/* 10. Factor bypass */}
              {selectedActionId === 'bypass_factor' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Punto Rocío Aparato (ADP):</span>
                    <span className="font-mono font-bold text-teal-400 text-sm">
                      {actionParams.adp}°C
                    </span>
                  </div>
                  <input
                    type="range"
                    min="4.0"
                    max="18.0"
                    step="0.5"
                    value={actionParams.adp}
                    onChange={(e) =>
                      setActionParams((prev) => ({
                        ...prev,
                        adp: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-teal-400"
                  />

                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="text-slate-300">Factor Bypass (BF):</span>
                    <span className="font-mono font-bold text-teal-400 text-sm">
                      {(actionParams.bypassFactor * 100).toFixed(1)}% (Contacto: {((1 - actionParams.bypassFactor) * 100).toFixed(1)}%)
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.02"
                    max="0.30"
                    step="0.01"
                    value={actionParams.bypassFactor}
                    onChange={(e) =>
                      setActionParams((prev) => ({
                        ...prev,
                        bypassFactor: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-teal-400"
                  />
                </div>
              )}

              {/* 11. SHR */}
              {selectedActionId === 'sensible_heat_ratio' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Factor de Calor Sensible del Local (SHR):</span>
                    <span className="font-mono font-bold text-purple-400 text-sm">
                      {actionParams.shrTarget.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.45"
                    max="0.95"
                    step="0.05"
                    value={actionParams.shrTarget}
                    onChange={(e) =>
                      setActionParams((prev) => ({
                        ...prev,
                        shrTarget: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-purple-400"
                  />

                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="text-slate-300">Salto Térmico de Impulsión:</span>
                    <span className="font-mono font-bold text-purple-400 text-sm">
                      -{actionParams.deltaTSupply}°C respecto al local
                    </span>
                  </div>
                  <input
                    type="range"
                    min="4"
                    max="18"
                    step="0.5"
                    value={actionParams.deltaTSupply}
                    onChange={(e) =>
                      setActionParams((prev) => ({
                        ...prev,
                        deltaTSupply: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-purple-400"
                  />
                </div>
              )}

              {/* 12. Humidificación de vapor */}
              {selectedActionId === 'steam_humidification' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Humedad Específica Final (w):</span>
                    <span className="font-mono font-bold text-purple-400 text-sm">
                      {actionParams.targetWSteam} g/kg
                    </span>
                  </div>
                  <input
                    type="range"
                    min={Math.max(5.0, (fromPoint ? fromPoint.w * 1000 + 0.5 : 8)).toFixed(1)}
                    max="18.0"
                    step="0.2"
                    value={actionParams.targetWSteam}
                    onChange={(e) =>
                      setActionParams((prev) => ({
                        ...prev,
                        targetWSteam: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-purple-400"
                  />
                  <p className="text-[11px] text-slate-400">
                    Inyección isotérmica de vapor seco a 100°C. La temperatura seca se mantiene prácticamente constante mientras la humedad absoluta se incrementa en vertical.
                  </p>
                </div>
              )}

              {/* 13. Humidificación por agua */}
              {selectedActionId === 'water_humidification' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Eficiencia Lavador Adiabático (η):</span>
                    <span className="font-mono font-bold text-emerald-400 text-sm">
                      {(actionParams.efficiencyWasher * 100).toFixed(0)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.40"
                    max="0.95"
                    step="0.05"
                    value={actionParams.efficiencyWasher}
                    onChange={(e) =>
                      setActionParams((prev) => ({
                        ...prev,
                        efficiencyWasher: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-emerald-400"
                  />
                  <p className="text-[11px] text-slate-400">
                    Proceso isentálpico (h = cte). El agua absorbe calor latente de evaporación del propio aire, enfriándolo hacia su temperatura de bulbo húmedo.
                  </p>
                </div>
              )}

              {/* 14. Refrigeración */}
              {selectedActionId === 'cooling' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Temperatura Seca de Salida:</span>
                    <span className="font-mono font-bold text-sky-400 text-sm">
                      {actionParams.targetTdbCooling}°C
                    </span>
                  </div>
                  <input
                    type="range"
                    min="6.0"
                    max={Math.max(10.0, (fromPoint ? fromPoint.tdb - 1 : 20)).toFixed(1)}
                    step="0.5"
                    value={actionParams.targetTdbCooling}
                    onChange={(e) =>
                      setActionParams((prev) => ({
                        ...prev,
                        targetTdbCooling: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-sky-400"
                  />

                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="text-slate-300">Humedad Relativa de Salida:</span>
                    <span className="font-mono font-bold text-sky-400 text-sm">
                      {actionParams.targetRhCooling}% HR
                    </span>
                  </div>
                  <input
                    type="range"
                    min="75"
                    max="98"
                    step="1"
                    value={actionParams.targetRhCooling}
                    onChange={(e) =>
                      setActionParams((prev) => ({
                        ...prev,
                        targetRhCooling: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-sky-400"
                  />
                </div>
              )}
            </div>

            {/* Live Thermodynamic Diagnostic Preview */}
            {previewResult && (
              <div className="shrink-0 p-4 rounded-xl bg-slate-950/80 border border-cyan-500/30 space-y-3 shadow-lg">
                <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-cyan-400" />
                    <span className="text-xs font-bold text-white tracking-wide">
                      Previsualización Termodinámica en Vivo
                    </span>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-950/60 text-cyan-300 border border-cyan-500/30">
                    {previewResult.processConnection.name}
                  </span>
                </div>

                {/* Target Point Metrics */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
                  <div className="bg-white/[0.03] p-2 rounded-lg border border-white/5">
                    <span className="text-[10px] text-slate-400 block font-sans">T. Bulbo Seco (Tbs)</span>
                    <span className="text-amber-400 font-bold text-sm">
                      {previewResult.toPoint.tdb.toFixed(1)} °C
                    </span>
                  </div>
                  <div className="bg-white/[0.03] p-2 rounded-lg border border-white/5">
                    <span className="text-[10px] text-slate-400 block font-sans">Humedad Relativa (HR)</span>
                    <span className="text-rose-400 font-bold text-sm">
                      {previewResult.toPoint.rh.toFixed(1)} %
                    </span>
                  </div>
                  <div className="bg-white/[0.03] p-2 rounded-lg border border-white/5">
                    <span className="text-[10px] text-slate-400 block font-sans">Humedad Específica (w)</span>
                    <span className="text-emerald-400 font-bold text-sm">
                      {(previewResult.toPoint.w * 1000).toFixed(2)} g/kg
                    </span>
                  </div>
                  <div className="bg-white/[0.03] p-2 rounded-lg border border-white/5">
                    <span className="text-[10px] text-slate-400 block font-sans">Entalpía (h)</span>
                    <span className="text-cyan-400 font-bold text-sm">
                      {previewResult.toPoint.h.toFixed(1)} kJ/kg
                    </span>
                  </div>
                </div>

                {/* Vector Energetics */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono bg-black/40 p-2.5 rounded-lg border border-white/5">
                  <div>
                    <span className="text-[10px] text-slate-400 block font-sans">Potencia Total (Q)</span>
                    <span className="text-white font-bold">
                      {Math.abs(previewResult.metrics.qTotalKw).toFixed(2)} kW
                    </span>
                    <span className="text-[9.5px] text-slate-500 block">
                      ({previewResult.metrics.qTotalTR.toFixed(2)} TR)
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block font-sans">Salto Térmico (ΔT)</span>
                    <span className={previewResult.metrics.deltaTdb >= 0 ? 'text-orange-400 font-bold' : 'text-sky-400 font-bold'}>
                      {previewResult.metrics.deltaTdb >= 0 ? '+' : ''}{previewResult.metrics.deltaTdb.toFixed(1)} °C
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block font-sans">Factor Sensible (SHR)</span>
                    <span className="text-purple-400 font-bold">
                      {previewResult.metrics.shr.toFixed(2)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block font-sans">Condensados / Agua</span>
                    <span className="text-cyan-400 font-bold">
                      {previewResult.metrics.condensateLH > 0
                        ? `${previewResult.metrics.condensateLH.toFixed(2)} L/h`
                        : `${previewResult.metrics.moistureExchangeKgH > 0 ? '+' : ''}${previewResult.metrics.moistureExchangeKgH.toFixed(2)} kg/h`}
                    </span>
                  </div>
                </div>

                {/* Specific Summary / Notes */}
                {previewResult.metrics.specificSummary && (
                  <p className="text-[11px] text-amber-300/90 font-mono bg-amber-950/30 px-2.5 py-1.5 rounded border border-amber-500/20">
                    ℹ {previewResult.metrics.specificSummary}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between px-5 py-3 bg-[#14141a] border-t border-white/10">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="font-mono text-[11px]">
              Motor de Procesos Psicrométricos v4.2 · Aire a {(pressure / 1000).toFixed(1)} kPa
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              Cancelar
            </button>

            <button
              type="button"
              onClick={handleApply}
              disabled={!previewResult}
              className="px-5 py-2 rounded-xl text-xs font-bold text-black bg-gradient-to-r from-amber-400 to-amber-300 hover:from-amber-300 hover:to-amber-200 shadow-lg shadow-amber-400/20 flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
            >
              <Zap className="w-4 h-4 fill-black" />
              <span>Aplicar Acción al Diagrama</span>
            </button>
          </div>
        </div>

        {/* Full Catalog Overlay for All Real-World Examples */}
        {showAllExamplesCatalog && (
          <div className="absolute inset-0 z-50 bg-[#0c0c10]/98 backdrop-blur-md flex flex-col overflow-hidden animate-in fade-in duration-150">
            {/* Catalog Header */}
            <div className="flex items-center justify-between px-5 py-4 bg-[#14141a] border-b border-white/10 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-amber-500 to-rose-500 flex items-center justify-center shadow-md">
                  <BookOpen className="w-4 h-4 text-white" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-white">
                    Catálogo de Ejemplos Reales & Casos Prácticos de Ingeniería
                  </h3>
                  <p className="text-xs text-slate-400">
                    25+ transformaciones psicrométricas estandarizadas según normas RITE, ASHRAE 55, UNE 100713 y catálogos técnicos
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAllExamplesCatalog(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                title="Cerrar catálogo"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Catalog Filters & Search */}
            <div className="px-5 py-3 bg-black/40 border-b border-white/10 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-1.5 bg-black/60 p-1 rounded-xl border border-white/10 text-xs">
                {(['all', 'thermal', 'humidity', 'advanced'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCatalogCategoryFilter(cat)}
                    className={`px-3 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                      catalogCategoryFilter === cat
                        ? 'bg-amber-400 text-black font-bold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {cat === 'all' && 'Todos los Casos'}
                    {cat === 'thermal' && 'Cargas & Térmicas'}
                    {cat === 'humidity' && 'Humedad & Condensados'}
                    {cat === 'advanced' && 'Psicrometría Avanzada'}
                  </button>
                ))}
              </div>

              <div className="relative min-w-[260px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Buscar por aplicación, equipo, norma..."
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-black/60 border border-white/15 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400 font-mono"
                />
              </div>
            </div>

            {/* Catalog Cards Scrollable Area */}
            <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {allCatalogExamples.map(({ action, example }) => (
                <div
                  key={`${action.id}-${example.id}`}
                  className="p-4 rounded-xl bg-slate-900/80 border border-white/10 hover:border-amber-400/40 transition-all flex flex-col justify-between space-y-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: action.color }}
                        />
                        <span className="text-xs font-bold text-slate-300">
                          {action.label}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-950/60 text-cyan-300 border border-cyan-500/30">
                        {example.badge}
                      </span>
                    </div>

                    <h4 className="text-sm font-bold text-white tracking-tight">
                      {example.title}
                    </h4>

                    <p className="text-xs text-slate-300">
                      <strong className="text-slate-400 font-normal">Aplicación: </strong>
                      {example.application}
                    </p>

                    <p className="text-[11px] text-slate-400">
                      <strong className="text-slate-500 font-normal">Equipo: </strong>
                      {example.equipment}
                    </p>

                    <p className="text-xs text-slate-300/90 leading-relaxed font-secondary">
                      {example.description}
                    </p>

                    {example.engineeringTip && (
                      <div className="text-[11px] text-amber-200/90 bg-amber-500/10 p-2.5 rounded-lg border border-amber-500/20 flex items-start gap-1.5">
                        <Lightbulb className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        <span>
                          <strong>Tip: </strong>
                          {example.engineeringTip}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono text-slate-400">
                      {action.categoryLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        handleLoadExample(example, action.id);
                        setShowAllExamplesCatalog(false);
                      }}
                      className="px-3.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-sm"
                    >
                      <Zap className="w-3.5 h-3.5 fill-black" />
                      <span>Cargar en el Simulador</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
