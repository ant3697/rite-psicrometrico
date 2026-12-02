import React, { useEffect, useRef } from 'react';
import { PsychroParamKey, StatePoint } from '../types/psychrometrics';
import { Pin, Edit2, Check, X } from 'lucide-react';

export interface DiagramParamBadgeProps {
  param: PsychroParamKey;
  label: string;
  subLabel?: string;
  point: StatePoint;
  displayValue: string;
  currentNumeric: number;
  step: number;
  unit: string;
  color: string;
  x: number;
  y: number;
  isFixed: boolean;
  isEditing: boolean;
  editVal: string;
  onToggleFix: () => void;
  onStartEdit: () => void;
  onCommit: (val: string) => void;
  onCancel: () => void;
  onStep: (delta: number) => void;
  onChangeEditVal: (val: string) => void;
}

export const DiagramParamBadge: React.FC<DiagramParamBadgeProps> = ({
  param,
  label,
  subLabel,
  point: _point,
  displayValue,
  currentNumeric: _currentNumeric,
  step,
  unit,
  color,
  x,
  y,
  isFixed,
  isEditing,
  editVal,
  onToggleFix,
  onStartEdit,
  onCommit,
  onCancel,
  onStep,
  onChangeEditVal,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const badgeWidth = isEditing ? 224 : 124;
  const badgeHeight = isEditing ? 34 : 24;

  // Offset when editing to keep centered around target position
  const renderX = isEditing ? x - 45 : x;
  const renderY = isEditing ? y - 5 : y;

  return (
    <foreignObject
      x={renderX}
      y={renderY}
      width={badgeWidth}
      height={badgeHeight}
      className="overflow-visible pointer-events-auto select-none"
      style={{ pointerEvents: 'auto' }}
    >
      {isEditing ? (
        <div
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg border bg-[#0a0a0c]/95 shadow-[0_6px_20px_rgba(0,0,0,0.85)] ring-2 select-none"
          style={{
            borderColor: color,
            boxShadow: `0 0 16px ${color}55, 0 4px 12px rgba(0,0,0,0.8)`,
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {/* Pin toggle right inside edit mode */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFix();
            }}
            className={`p-1 rounded cursor-pointer transition-colors hover:bg-white/10 shrink-0 ${
              isFixed ? 'text-amber-400 bg-amber-400/20' : 'text-slate-400 hover:text-white'
            }`}
            style={{ color: isFixed ? color : undefined }}
            title={isFixed ? `${label} fijado constante (clic para desfijar)` : `Fijar ${label} constante`}
          >
            <Pin className={`w-3 h-3 ${isFixed ? 'fill-current' : ''}`} />
          </button>

          <span className="text-[10.5px] font-bold font-mono shrink-0" style={{ color }}>
            {label}:
          </span>

          {/* Stepper button [-] */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onStep(-step);
            }}
            className="w-5 h-5 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 shrink-0 active:scale-95 transition-transform"
            title={`Restar ${step}`}
          >
            -
          </button>

          {/* Numeric input */}
          <input
            ref={inputRef}
            type="number"
            step={step}
            value={editVal}
            onChange={(e) => onChangeEditVal(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') onCommit(editVal);
              if (e.key === 'Escape') onCancel();
            }}
            className="w-14 px-1 py-0.5 text-right bg-slate-950 border rounded text-white text-[11px] font-mono font-bold outline-none"
            style={{ borderColor: color }}
          />

          <span className="text-[9.5px] text-slate-300 font-mono shrink-0">{unit}</span>

          {/* Stepper button [+] */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onStep(step);
            }}
            className="w-5 h-5 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer border border-slate-700 shrink-0 active:scale-95 transition-transform"
            title={`Sumar ${step}`}
          >
            +
          </button>

          {/* Confirm check */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCommit(editVal);
            }}
            className="p-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer ml-0.5 shadow shrink-0 active:scale-95 transition-transform"
            title="Confirmar valor (Enter)"
          >
            <Check className="w-3 h-3" />
          </button>

          {/* Cancel X */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCancel();
            }}
            className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer shrink-0 active:scale-95 transition-transform"
            title="Cancelar (Esc)"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      ) : (
        <div
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-mono shadow-[0_2px_8px_rgba(0,0,0,0.6)] backdrop-blur-md transition-all select-none group cursor-pointer ${
            isFixed
              ? 'bg-[#0a0a0c]/95 ring-1 shadow-[0_0_12px_rgba(251,191,36,0.35)]'
              : 'bg-[#0a0a0c]/90 text-slate-200 hover:bg-slate-950 hover:shadow-lg'
          }`}
          style={{
            borderColor: color,
            boxShadow: isFixed ? `0 0 10px ${color}60` : undefined,
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {/* Pin toggle button */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFix();
            }}
            className={`p-0.5 rounded transition-all cursor-pointer hover:bg-white/10 shrink-0 ${
              isFixed ? 'bg-white/10' : 'text-slate-400 hover:text-white'
            }`}
            style={{ color }}
            title={isFixed ? `${label} fijado constante (clic para desfijar)` : `Fijar ${label} constante`}
          >
            <Pin className={`w-2.5 h-2.5 ${isFixed ? 'fill-current' : ''}`} />
          </button>

          {/* Clickable value button */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onStartEdit();
            }}
            className="flex items-center gap-1 cursor-pointer hover:underline text-left"
            title="Clic para introducir y fijar valor numérico"
          >
            <span className="font-bold shrink-0" style={{ color }}>
              {label}:
            </span>
            <span className="font-bold text-white group-hover:underline">
              {displayValue}
            </span>
            {subLabel && (
              <span className="text-[8.5px] opacity-75 shrink-0" style={{ color }}>
                {subLabel}
              </span>
            )}
            <Edit2 className="w-2 h-2 opacity-40 group-hover:opacity-100 ml-0.5 shrink-0" style={{ color }} />
          </button>
        </div>
      )}
    </foreignObject>
  );
};
