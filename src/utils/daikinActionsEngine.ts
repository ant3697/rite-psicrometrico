import {
  StatePoint,
  ProcessConnection,
  DaikinActionType,
  UnitSystem,
} from '../types/psychrometrics';
import {
  C_PA,
  P_ATM_STANDARD,
  solveStatePoint,
  getSaturationHumidityRatio,
  getSaturationVaporPressure,
  getHumidityRatioFromPv,
  getWFromTdbRh,
  getEnthalpy,
  getDewPoint,
  getWetBulb,
  getSpecificVolume,
  UnitConvert,
} from './psychrolib';

export interface DaikinRealWorldExample {
  id: string;
  title: string;
  application: string;
  equipment: string;
  badge: string;
  description: string;
  params: Record<string, any>;
  suggestedFromPoint?: { tdb: number; rh: number; name: string };
  suggestedSecondaryPoint?: { tdb: number; rh: number; name: string };
  engineeringTip: string;
}

export interface DaikinActionMetadata {
  id: DaikinActionType;
  label: string;
  category: 'thermal' | 'humidity' | 'advanced';
  categoryLabel: string;
  color: string;
  badgeBg: string;
  badgeBorder: string;
  description: string;
  formula: string;
  needsSecondaryPoint?: boolean;
  defaultParams: Record<string, number | string>;
  realWorldExamples: DaikinRealWorldExample[];
}

export const DAIKIN_ACTIONS_LIST: DaikinActionMetadata[] = [
  // 1. Aire mezclado
  {
    id: 'mixed_air',
    label: 'Aire mezclado',
    category: 'advanced',
    categoryLabel: 'Psicrometría Avanzada & Equipos',
    color: '#F59E0B',
    badgeBg: 'rgba(245, 158, 11, 0.15)',
    badgeBorder: 'rgba(245, 158, 11, 0.4)',
    description: 'Mezcla adiabática de dos corrientes de aire (ej. Aire Exterior + Retorno) mediante la regla de la palanca inversa.',
    formula: 'w_M = α·w_1 + (1-α)·w_2  |  h_M = α·h_1 + (1-α)·h_2',
    needsSecondaryPoint: true,
    defaultParams: {
      mixingRatio: 30, // 30% outdoor air
    },
    realWorldExamples: [
      {
        id: 'office_standard_mix',
        title: 'Oficinas RITE (30% Aire Exterior + 70% Retorno)',
        application: 'Edificio Terciario - Ventilación Higiénica IDA 2 estándar',
        equipment: 'UTA Modular con caja de mezcla de compuertas motorizadas',
        badge: 'Norma RITE / IDA 2',
        description: 'Mezcla estándar de verano: aire exterior cálido (34°C, 40% HR) con retorno climatizado de oficinas (24°C, 50% HR) al 30% de aire de ventilación.',
        params: { mixingRatio: 30, volumeFlow: 4500 },
        suggestedFromPoint: { tdb: 34.0, rh: 40.0, name: 'Aire Exterior Verano (34°C, 40%)' },
        suggestedSecondaryPoint: { tdb: 24.0, rh: 50.0, name: 'Retorno Confort Oficinas (24°C, 50%)' },
        engineeringTip: 'Regla de la palanca inversa: el punto de mezcla resultante se sitúa exactamente sobre el segmento recto, a un 30% de distancia del retorno.',
      },
      {
        id: 'free_cooling_mix',
        title: 'Free-Cooling / Economizador (85% Aire Exterior)',
        application: 'Ahorro Energético en Entretiempo (Primavera / Otoño)',
        equipment: 'Compuertas modulantes de economizador con control entálpico',
        badge: 'Economizador 100% Ahorro',
        description: 'Aprovecha aire exterior templado (16°C, 65% HR) para climatizar salas con alta carga interna de ordenadores sin arrancar compresores.',
        params: { mixingRatio: 85, volumeFlow: 6000 },
        suggestedFromPoint: { tdb: 16.0, rh: 65.0, name: 'Aire Exterior Fresco (16°C, 65%)' },
        suggestedSecondaryPoint: { tdb: 25.0, rh: 50.0, name: 'Retorno Sala Ocupada (25°C, 50%)' },
        engineeringTip: 'Permite reducir hasta un 40% el consumo eléctrico anual en climatizadores comerciales comparando entalpías exterior vs retorno.',
      },
      {
        id: 'extreme_climate_mix',
        title: 'Clima Extremo / Mínima Ventilación (15% Aire Exterior)',
        application: 'Ola de calor en verano o heladas bajo cero en invierno',
        equipment: 'Caja de mezcla con sonda de calidad de aire CO₂ modulante',
        badge: 'Carga Térmica Mínima',
        description: 'En condiciones de temperatura extrema se restringe la ventilación al mínimo legal imprescindible para no saturar las baterías térmicas.',
        params: { mixingRatio: 15, volumeFlow: 3500 },
        suggestedFromPoint: { tdb: 40.0, rh: 30.0, name: 'Aire Exterior Ola Calor (40°C)' },
        suggestedSecondaryPoint: { tdb: 24.0, rh: 50.0, name: 'Retorno Climatizado (24°C)' },
        engineeringTip: 'El punto de mezcla queda muy próximo al retorno, protegiendo la potencia nominal de la batería frigorífica.',
      },
      {
        id: 'problema1_malaga_mass_mix',
        title: 'Problema 1: Mezcla Másica Directa (Centro Educativo en Málaga)',
        application: 'Climatización escolar: 2 kg/s Retorno (20°C, 50%) + 1 kg/s Exterior (35°C, 30%)',
        equipment: 'Cámara de mezcla adiabática con compuertas de regulación másica proporcional',
        badge: 'Caudal Másico Directo (m₁=2 kg/s, m₂=1 kg/s)',
        description: 'Fracciones másicas: x_ret = 66.7%, x_ext = 33.3%. Resultado de mezcla: tbs_M = 25.0°C, w_M = 8.47 g/kg, h_M = 45.66 kJ/kg.',
        params: { mixingRatio: 33.33, volumeFlow: 9000 },
        suggestedFromPoint: { tdb: 35.0, rh: 30.0, name: 'P2: Ext. Málaga (35°C, 30%)' },
        suggestedSecondaryPoint: { tdb: 20.0, rh: 50.0, name: 'P1: Ret. Aulas (20°C, 50%)' },
        engineeringTip: 'Regla de la palanca: la distancia de P2 a PM es el 66.7% del segmento, situando la mezcla a 25.0°C con h = 45.66 kJ/kg.',
      },
      {
        id: 'problema2_sevilla_volumetric_mix',
        title: 'Problema 2: Mezcla con Caudales Volumétricos (Instalación en Sevilla)',
        application: 'Ventilación: 1200 m³/h Retorno (18°C, 60%) + 800 m³/h Exterior (32°C, 40%)',
        equipment: 'Unidad de tratamiento de aire con conversión mediante volúmenes específicos reales',
        badge: 'Volumen Específico (1200 + 800 m³/h)',
        description: 'v_A = 0.830 m³/kg, v_B = 0.875 m³/kg -> m_A = 1445.8 kg/h (61.26%), m_B = 914.3 kg/h (38.74%). Mezcla: tbs_M = 23.4°C, w_M = 9.24 g/kg.',
        params: { mixingRatio: 38.74, volumeFlow: 2000 },
        suggestedFromPoint: { tdb: 32.0, rh: 40.0, name: 'PB: Ext. Sevilla (32°C, 40%)' },
        suggestedSecondaryPoint: { tdb: 18.0, rh: 60.0, name: 'PA: Ret. Sevilla (18°C, 60%)' },
        engineeringTip: 'El aire caliente y húmedo tiene mayor volumen específico (menor densidad), por lo que 800 m³/h representan menor proporción másica real.',
      },
      {
        id: 'problema3_oposiciones_andalucia',
        title: 'Problema 3: Examen Oficial Oposiciones Andalucía (Caudal + Bulbo Húmedo)',
        application: 'Oposiciones Junta de Andalucía: 750 m³/h (23°C, 45%) + 950 m³/h (42°C seca, 26°C húmeda)',
        equipment: 'Representación en ábaco psicrométrico a 101.325 kPa y cálculo completo de los 7 parámetros',
        badge: 'Examen Oficial Andalucía',
        description: 'Lectura con t_bh=26°C: w₂=14.0 g/kg, h₂=80.5 kJ/kg. Mezcla resultante: tbs=33.3°C, tbh=22.2°C, tpr=15.8°C, HR=41%, w=11.21 g/kg, h=63.32 kJ/kg, v=0.878 m³/kg.',
        params: { mixingRatio: 54.18, volumeFlow: 1700 },
        suggestedFromPoint: { tdb: 42.0, rh: 27.6, name: 'P2: Ext. Andalucía (42°C, tbh 26°C)' },
        suggestedSecondaryPoint: { tdb: 23.0, rh: 45.0, name: 'P1: Recirculado Interior (23°C, 45%)' },
        engineeringTip: 'Al cortar la isoterma de 42°C con la línea de bulbo húmedo de 26°C se define unívocamente el estado exterior con w = 14.0 g/kg.',
      },
      {
        id: 'problema4_hospital_cadiz_inverse',
        title: 'Problema 4: Problema Inverso con Restricción Térmica 28°C (Hospital Cádiz)',
        application: 'Climatización zona estéril: Retorno 2000 kg/h (22°C, 8 g/kg) + Exterior (38°C, 16 g/kg) con tbs_M ≤ 28°C',
        equipment: 'Control térmico modulante de compuertas de admisión de aire exterior en UTA hospitalaria',
        badge: 'Restricción Térmica Límite (Hospital)',
        description: 'Despeje algebraico de balance: m_ext_máx = 1200 kg/h (37.5%). Condiciones límite de mezcla: w_M = 11.0 g/kg, h_M = 53.5 kJ/kg.',
        params: { mixingRatio: 37.5, volumeFlow: 2700 },
        suggestedFromPoint: { tdb: 38.0, rh: 37.8, name: 'PE: Ext. Cádiz (38°C, w=16g/kg)' },
        suggestedSecondaryPoint: { tdb: 22.0, rh: 48.4, name: 'PR: Ret. Hospital (22°C, w=8g/kg)' },
        engineeringTip: 'Al fijar la restricción en 28°C sobre la recta de unión, la relación (28-22)/(38-22) = 6/16 = 37.5% impone el caudal exterior máximo admisible.',
      },
    ],
  },

  // 2. Calefacción
  {
    id: 'heating',
    label: 'Calefacción',
    category: 'thermal',
    categoryLabel: 'Cargas & Térmicas',
    color: '#F97316',
    badgeBg: 'rgba(249, 115, 22, 0.15)',
    badgeBorder: 'rgba(249, 115, 22, 0.4)',
    description: 'Calentamiento sensible a humedad específica constante (w = cte). La temperatura seca aumenta y la humedad relativa desciende.',
    formula: 'Q_cal = m·c_pa·(T_2 - T_1)  |  w_2 = w_1',
    defaultParams: {
      deltaT: 10, // +10°C rise
    },
    realWorldExamples: [
      {
        id: 'preheat_antifreeze',
        title: 'Batería de Precalentamiento Anti-hielo (ΔT = +14°C)',
        application: 'Tratamiento de Invierno en Clima Frío (Entrada de UTA)',
        equipment: 'Batería de agua caliente a 80/60°C o resistencia eléctrica modulante',
        badge: 'Protección Anti-congelación',
        description: 'Eleva el aire exterior bajo cero (-2°C, 85% HR) hasta +12°C para evitar congelar el condensado del recuperador de calor o la batería fría.',
        params: { deltaT: 14, volumeFlow: 3500 },
        suggestedFromPoint: { tdb: -2.0, rh: 85.0, name: 'Aire Exterior Invierno (-2°C, 85%)' },
        engineeringTip: 'Proceso sensible puro: la humedad absoluta se mantiene rigurosamente constante (w = cte). La HR disminuye drásticamente.',
      },
      {
        id: 'reheat_dehum',
        title: 'Postcalentamiento en Deshumidificación / Reheat (ΔT = +6°C)',
        application: 'Climatización Hospitalaria / Quirófanos / Procesos de Confort',
        equipment: 'Batería de recuperación de calor por condensador flotante',
        badge: 'Reheat sin Gasto Extra',
        description: 'Tras sobreenfriar el aire a 13°C (95% HR) para condensar humedad en verano, se recalienta a 19°C para impulsarlo en condiciones de confort.',
        params: { deltaT: 6, volumeFlow: 2800 },
        suggestedFromPoint: { tdb: 13.0, rh: 95.0, name: 'Salida Batería Fría (13°C, 95%)' },
        engineeringTip: 'Aprovecha el calor residual de condensación de la bomba de calor sin consumir energía primaria adicional.',
      },
    ],
  },

  // 3. Capacidad calefacción
  {
    id: 'heating_capacity',
    label: 'Capacidad calefacción',
    category: 'thermal',
    categoryLabel: 'Cargas & Térmicas',
    color: '#FB923C',
    badgeBg: 'rgba(251, 146, 60, 0.15)',
    badgeBorder: 'rgba(251, 146, 60, 0.4)',
    description: 'Dimensionamiento de la potencia térmica requerida (kW, kcal/h, BTU/h) para alcanzar la consigna de impulsión o confort.',
    formula: 'Q_total = m·(h_2 - h_1)  |  Caudal_agua = Q / (c_w·ΔT_w)',
    defaultParams: {
      capacityKw: 15, // 15 kW target
    },
    realWorldExamples: [
      {
        id: 'office_heating_coil',
        title: 'Batería de Calor UTA Oficinas (20 kW)',
        application: 'Módulo de Calefacción para 3.200 m³/h en Edificio Terciario',
        equipment: 'Batería de tubos de cobre y aletas de aluminio alimentada por bomba de calor de alta eficiencia',
        badge: 'Diseño Térmico 20 kW',
        description: 'Calcula el salto térmico y el caudal másico de agua de primario requerido para calefactar el aire impulsado en horario laboral.',
        params: { capacityKwHeating: 20, volumeFlow: 3200 },
        suggestedFromPoint: { tdb: 8.0, rh: 70.0, name: 'Entrada Batería (8°C, 70%)' },
        engineeringTip: 'Permite calcular inmediatamente el caudal hidráulico: Caudal_agua [L/h] = Q [kW] · 3600 / (4.186 · ΔT_agua).',
      },
      {
        id: 'warehouse_heating',
        title: 'Calefacción de Gran Caudal Nave Industrial (65 kW)',
        application: 'Climatizador de gran caudal (8.500 m³/h) en almacén logístico',
        equipment: 'Batería de agua sobrecalentada / vapor de 4 filas de tubos',
        badge: 'Industrial 65 kW',
        description: 'Compensa las infiltraciones de aire en muelles de carga y pérdidas por cubierta en grandes volúmenes.',
        params: { capacityKwHeating: 65, volumeFlow: 8500 },
        suggestedFromPoint: { tdb: 4.0, rh: 65.0, name: 'Entrada Nave (4°C)' },
        engineeringTip: 'Para naves de gran altura, se recomienda verificar que la temperatura de impulsión no supere en 15°C al ambiente para evitar estratificación térmica.',
      },
    ],
  },

  // 4. Capacidad refrigeración
  {
    id: 'cooling_capacity',
    label: 'Capacidad refrigeración',
    category: 'thermal',
    categoryLabel: 'Cargas & Térmicas',
    color: '#38BDF8',
    badgeBg: 'rgba(56, 189, 248, 0.15)',
    badgeBorder: 'rgba(56, 189, 248, 0.4)',
    description: 'Balance frigorífico total con desglose en potencia sensible, potencia latente, Toneladas de Refrigeración (TR) y SHR.',
    formula: 'Q_total = m·|h_2 - h_1|  |  Q_s = m·c_pa·|T_2 - T_1|  |  Q_l = Q_t - Q_s',
    defaultParams: {
      capacityKw: 25, // 25 kW total cooling
      shr: 0.75,
    },
    realWorldExamples: [
      {
        id: 'commercial_cooling_coil',
        title: 'Batería Fría Climatizador Terciario (30 kW, SHR = 0.75)',
        application: 'Batería de agua fría 7/12°C en UTA para 4.000 m³/h',
        equipment: 'Batería de 6 filas con aletas corrugadas de alta eficiencia',
        badge: 'Potencia Frigorífica 30 kW (8.5 TR)',
        description: 'Desglosa la potencia total en 22.5 kW sensibles (bajar temperatura de 27°C a 14°C) y 7.5 kW latentes (condensación de vapor de agua).',
        params: { capacityKwCooling: 30, shrCooling: 0.75, volumeFlow: 4000 },
        suggestedFromPoint: { tdb: 27.0, rh: 55.0, name: 'Entrada Batería Fría (27°C, 55%)' },
        engineeringTip: 'El SHR = 0.75 indica que el 75% del consumo eléctrico del compresor enfría aire y el 25% extrae humedad líquida.',
      },
      {
        id: 'datacenter_cooling',
        title: 'Climatizador de Precisión Data Center (50 kW, SHR = 0.95)',
        application: 'Sala de Servidores y Racks de Telecomunicaciones',
        equipment: 'Unidad de precisión CRAC con ventiladores EC inverter',
        badge: 'Data Center Sensible Puro',
        description: 'Prácticamente el 100% de la potencia frigorífica se dedica a calor sensible disipado por servidores, minimizando la pérdida de humedad.',
        params: { capacityKwCooling: 50, shrCooling: 0.95, volumeFlow: 6500 },
        suggestedFromPoint: { tdb: 32.0, rh: 30.0, name: 'Retorno Pasillo Caliente (32°C, 30%)' },
        engineeringTip: 'En salas de servidores se busca SHR ≥ 0.95 para evitar condensaciones accidentales y desperdicio de agua.',
      },
    ],
  },

  // 5. Condensado
  {
    id: 'condensate',
    label: 'Condensado',
    category: 'humidity',
    categoryLabel: 'Humedad & Condensados',
    color: '#06B6D4',
    badgeBg: 'rgba(6, 182, 212, 0.15)',
    badgeBorder: 'rgba(6, 182, 212, 0.4)',
    description: 'Cálculo del caudal de agua líquida condensada en la batería deshumidificadora (L/h y L/día) y dimensionamiento del drenaje.',
    formula: 'm_cond = m_aire·(w_1 - w_2)·3600 [L/h]  |  Q_l = m_cond·h_fg / 3600',
    defaultParams: {
      targetRh: 90,
    },
    realWorldExamples: [
      {
        id: 'coastal_condensate',
        title: 'Clima Costero Mediterráneo / Tropical (Alta Producción)',
        application: 'Dimensionamiento de la bandeja y tubería de drenaje de condensados',
        equipment: 'Bandeja inclinada de acero inoxidable AISI 304 con sifón autocebante',
        badge: 'Producción > 25 Litros/hora',
        description: 'Tratando aire exterior costero húmedo (30°C, 75% HR) enfriado a 13°C (92% HR) se extraen más de 25 L/h de agua líquida.',
        params: { targetRhCondensate: 92, volumeFlow: 5000 },
        suggestedFromPoint: { tdb: 30.0, rh: 75.0, name: 'Aire Exterior Húmedo (30°C, 75%)' },
        engineeringTip: 'Es imprescindible calcular la altura del sifón en función de la presión negativa del ventilador: h_sifón [mm] > P_est [mm c.a.] + 25 mm.',
      },
      {
        id: 'spa_pool_condensate',
        title: 'Deshumidificadora de Spa / Piscina Climatizada',
        application: 'Recuperación de agua condensada y control de condensaciones en cerramientos',
        equipment: 'Deshumidificador termodinámico de circuito cerrado',
        badge: 'Recuperación de Agua',
        description: 'Extrae la evaporación masiva del agua de la lámina de piscina para proteger la estructura del edificio.',
        params: { targetRhCondensate: 95, volumeFlow: 3500 },
        suggestedFromPoint: { tdb: 29.0, rh: 70.0, name: 'Ambiente Piscina (29°C, 70%)' },
        engineeringTip: 'El agua condensada puede reconducirse al vaso de compensación de la piscina tras filtrado para ahorrar agua de red.',
      },
    ],
  },

  // 6. Conectar
  {
    id: 'connect',
    label: 'Conectar',
    category: 'advanced',
    categoryLabel: 'Psicrometría Avanzada & Equipos',
    color: '#94A3B8',
    badgeBg: 'rgba(148, 163, 184, 0.15)',
    badgeBorder: 'rgba(148, 163, 184, 0.4)',
    description: 'Trazado de línea de transformación directa entre dos puntos seleccionados con cálculo de vector termodinámico completo.',
    formula: 'Vector = (ΔT, Δw, Δh)  |  SHR = Q_s / Q_t',
    defaultParams: {},
    realWorldExamples: [
      {
        id: 'supply_to_room_vector',
        title: 'Evolución de Impulsión a Confort Interior en Sala',
        application: 'Comprobación de la mezcla y difusión de aire en zona ocupada',
        equipment: 'Difusores rotacionales de alta inducción',
        badge: 'Transformación Real',
        description: 'Conecta directamente el estado del aire impulsado por los difusores (ej. 16°C, 80% HR) con el punto de confort ambiente (24°C, 50% HR).',
        params: {},
        engineeringTip: 'El vector resultante calcula automáticamente la pendiente real, la potencia sensible, latente y el balance entálpico exacto.',
      },
      {
        id: 'heat_recovery_vector',
        title: 'Recuperador de Calor de Flujo Cruzado (Eficiencia 75%)',
        application: 'Recuperación de energía en UTA según RITE IT 1.2.4.5.2',
        equipment: 'Recuperador estático de aluminio con lamas de alta eficiencia',
        badge: 'RITE Eficiencia ≥ 73%',
        description: 'Conecta el aire exterior frío de invierno (3°C, 80% HR) con la salida precalentada tras recuperar calor del aire de extracción (18°C, 35% HR).',
        params: {},
        suggestedFromPoint: { tdb: 3.0, rh: 80.0, name: 'Aire Exterior Invierno (3°C, 80%)' },
        suggestedSecondaryPoint: { tdb: 18.0, rh: 35.0, name: 'Salida Recuperador (18°C, 35%)' },
        engineeringTip: 'Permite reducir drásticamente la potencia de la batería de calor principal aprovechando la entalpía del aire expulsado.',
      },
    ],
  },

  // 7. Descarga
  {
    id: 'discharge',
    label: 'Descarga',
    category: 'advanced',
    categoryLabel: 'Psicrometría Avanzada & Equipos',
    color: '#EAB308',
    badgeBg: 'rgba(234, 179, 8, 0.15)',
    badgeBorder: 'rgba(234, 179, 8, 0.4)',
    description: 'Calentamiento mecánico del ventilador de impulsión hacia la descarga (incremento de temperatura a humedad constante w=cte).',
    formula: 'ΔT_fan = ΔP_est / (η_fan·ρ·c_pa)  [~0.5 a 1.5°C]',
    defaultParams: {
      pressurePa: 300, // 300 Pa
      efficiency: 0.65, // 65% fan eff
    },
    realWorldExamples: [
      {
        id: 'plug_fan_heating',
        title: 'Calentamiento Mecánico Ventilador Plug-Fan (+1.2°C)',
        application: 'Ventilador EC de media/alta presión en climatizador / UTA',
        equipment: 'Plug-Fan con rodete de palas hacia atrás y motor síncrono EC (ΔP = 450 Pa)',
        badge: 'Calentamiento +1.2°C',
        description: 'Las pérdidas aerodinámicas y la energía mecánica comunicada al flujo de aire se degradan en forma de calor sensible (+1.2°C a w = cte).',
        params: { pressurePa: 450, efficiencyFan: 0.68, volumeFlow: 4000 },
        suggestedFromPoint: { tdb: 14.0, rh: 90.0, name: 'Salida Batería Fría (14°C, 90%)' },
        engineeringTip: 'En verano este incremento térmico reduce ligeramente la HR y debe sumarse a la carga térmica que debe vencer el climatizador.',
      },
      {
        id: 'low_pressure_fan',
        title: 'Red de Conductos de Baja Presión (+0.6°C)',
        application: 'Distribución interior silenciosa en hotel o biblioteca (ΔP = 220 Pa)',
        equipment: 'Ventilador de acoplamiento directo de alta eficiencia (η = 75%)',
        badge: 'Baja Pérdida de Carga',
        description: 'Minimiza la penalización de calentamiento del ventilador optimizando el dimensionamiento aerodinámico.',
        params: { pressurePa: 220, efficiencyFan: 0.75, volumeFlow: 2500 },
        engineeringTip: 'Un diseño eficiente de conductos ahorra energía eléctrica en el ventilador y reduce la carga térmica en el aire de impulsión.',
      },
    ],
  },

  // 8. Deshumidificación
  {
    id: 'dehumidification',
    label: 'Deshumidificación',
    category: 'humidity',
    categoryLabel: 'Humedad & Condensados',
    color: '#6366F1',
    badgeBg: 'rgba(99, 102, 241, 0.15)',
    badgeBorder: 'rgba(99, 102, 241, 0.4)',
    description: 'Reducción de la humedad específica del aire por enfriamiento o mediante rotor desecante/químico isentálpico.',
    formula: 'Δw = w_1 - w_2 < 0  |  m_agua = m·|Δw|·3600 kg/h',
    defaultParams: {
      targetW: 7.0, // target 7.0 g/kg
      mode: 'cooling', // 'cooling' | 'desiccant'
    },
    realWorldExamples: [
      {
        id: 'hospital_dehumid',
        title: 'Quirófano Hospitalario (Deshumidificación Profunda w = 5.5 g/kg)',
        application: 'Área quirúrgica de flujo laminar según norma UNE 100713 / RITE',
        equipment: 'Batería fría de expansión directa a 5°C con postcalentamiento modulante',
        badge: 'Hospital / UNE 100713',
        description: 'Mantiene una humedad relativa controlada entre 45% y 50% a 20°C para confort estéril del equipo médico y prevenir infecciones.',
        params: { targetWDehumid: 5.5, dehumidMode: 'cooling' },
        suggestedFromPoint: { tdb: 24.0, rh: 65.0, name: 'Retorno Húmedo (24°C, 65%)' },
        engineeringTip: 'El aire se enfría hasta su punto de rocío a 5.5 g/kg y luego se postcalienta con calor recuperado para evitar hipotermia del paciente.',
      },
      {
        id: 'pharma_desiccant',
        title: 'Secado Farmacéutico / Rotor Desecante (w = 3.5 g/kg)',
        application: 'Liofilización y envasado de cápsulas hidrosensibles',
        equipment: 'Rotor de gel de sílice con sector de reactivación térmica a 120°C',
        badge: 'Desecante Isentálpico',
        description: 'Deshumidificación química por adsorción: la humedad baja hasta 3.5 g/kg mientras la temperatura del aire asciende por el calor de adsorción (h ≈ cte).',
        params: { targetWDehumid: 3.5, dehumidMode: 'desiccant' },
        suggestedFromPoint: { tdb: 22.0, rh: 50.0, name: 'Entrada Rotor (22°C, 50%)' },
        engineeringTip: 'Permite alcanzar humedades relativas inferiores al 20% que son inalcanzables con baterías de agua fría convencionales por riesgo de congelación.',
      },
    ],
  },

  // 9. Enfriar hasta la saturación
  {
    id: 'cool_to_saturation',
    label: 'Enfriar hasta la saturación',
    category: 'advanced',
    categoryLabel: 'Psicrometría Avanzada & Equipos',
    color: '#0284C7',
    badgeBg: 'rgba(2, 132, 199, 0.15)',
    badgeBorder: 'rgba(2, 132, 199, 0.4)',
    description: 'Enfriamiento sensible puro (w = cte) hasta alcanzar exactamente el punto de rocío sobre la curva de saturación (HR = 100%).',
    formula: 'T_2 = T_pr,1  |  w_2 = w_1  |  HR_2 = 100%  |  Q_s = m·c_pa·(T_1 - T_pr)',
    defaultParams: {},
    realWorldExamples: [
      {
        id: 'dew_point_check',
        title: 'Verificación de Condensación en Superficies y Aislamiento',
        application: 'Prevención de condensación intersticial en conductos y vigas frías',
        equipment: 'Vigas frías activas o conductos de chapa desnuda en falsos techos',
        badge: 'Punto de Rocío Crítico',
        description: 'Calcula exactamente la temperatura a la que el aire del local condensará rocío si entra en contacto con tuberías de agua fría no aisladas.',
        params: {},
        suggestedFromPoint: { tdb: 26.0, rh: 60.0, name: 'Aire de Sala (26°C, 60% HR)' },
        engineeringTip: 'La temperatura de impulsión del agua en vigas frías debe mantenerse siempre al menos 1.5°C por encima de este punto de rocío.',
      },
      {
        id: 'surface_condensation_pipe',
        title: 'Límite de Condensación en Tuberías de Agua Fría 7°C',
        application: 'Cálculo de espesor de aislamiento elastomérico (Armaflex)',
        equipment: 'Red de distribución de agua fría en falso techo de oficinas',
        badge: 'Aislamiento Térmico',
        description: 'Determina si el aire en el falso techo (28°C, 65% HR, Tpr = 20.8°C) condensará sobre tuberías no aisladas a 7°C, provocando goteras y moho.',
        params: {},
        suggestedFromPoint: { tdb: 28.0, rh: 65.0, name: 'Falso Techo Húmedo (28°C, 65%)' },
        engineeringTip: 'Si la temperatura superficial desciende por debajo de la temperatura de rocío (100% saturación), la condensación es inmediata e inevitable.',
      },
    ],
  },

  // 10. Factor bypass
  {
    id: 'bypass_factor',
    label: 'Factor bypass',
    category: 'advanced',
    categoryLabel: 'Psicrometría Avanzada & Equipos',
    color: '#14B8A6',
    badgeBg: 'rgba(20, 184, 166, 0.15)',
    badgeBorder: 'rgba(20, 184, 166, 0.4)',
    description: 'Modelo de batería real: mezcla entre aire no contactado (BF) y aire saturado al Punto de Rocío del Aparato (ADP).',
    formula: 'BF = (T_2 - ADP)/(T_1 - ADP)  |  CF = 1 - BF  |  w_2 = w_adp + BF·(w_1 - w_adp)',
    defaultParams: {
      adp: 10.0, // 10°C ADP
      bypassFactor: 0.10, // BF = 0.10 (10%)
    },
    realWorldExamples: [
      {
        id: 'commercial_coil_bf',
        title: 'Batería Fría Comercial (BF = 0.15, 4 Filas)',
        application: 'Climatizador estándar para oficinas y locales comerciales',
        equipment: 'Batería de expansión directa de 4 filas con aletas de paso 2.1 mm',
        badge: 'Serpentín 4 Filas (BF=0.15)',
        description: 'Un 15% del aire pasa entre las aletas sin tocar el metal frío; el aire de salida es la mezcla física entre la entrada y el punto de rocío del aparato (ADP a 10°C).',
        params: { bypassFactor: 0.15, adp: 10.0 },
        suggestedFromPoint: { tdb: 26.0, rh: 55.0, name: 'Entrada Batería (26°C, 55%)' },
        engineeringTip: 'Factor de contacto CF = 1 - BF = 85%. Conocer el BF real del catálogo técnico permite calcular el punto de salida exacto sin simplificaciones ideales.',
      },
      {
        id: 'deep_coil_bf',
        title: 'Batería Profunda de Alta Eficiencia (BF = 0.05, 8 Filas)',
        application: 'UTA Hospitalaria o Deshumidificación de Proceso Industrial',
        equipment: 'Batería profunda de 8 filas de tubos y aletas de alta densidad',
        badge: 'Alta Eficiencia (BF=0.05)',
        description: 'Reduce el bypass a solo el 5%, logrando que el 95% del caudal contacte la superficie fría para una deshumidificación máxima.',
        params: { bypassFactor: 0.05, adp: 8.5 },
        suggestedFromPoint: { tdb: 28.0, rh: 60.0, name: 'Entrada Mezcla Húmeda (28°C)' },
        engineeringTip: 'Un BF bajo exige mayor potencia de ventilador por el aumento de la pérdida de carga estática a través del serpentín.',
      },
    ],
  },

  // 11. Factor de calor sensible
  {
    id: 'sensible_heat_ratio',
    label: 'Factor de calor sensible',
    category: 'advanced',
    categoryLabel: 'Psicrometría Avanzada & Equipos',
    color: '#8B5CF6',
    badgeBg: 'rgba(139, 92, 246, 0.15)',
    badgeBorder: 'rgba(139, 92, 246, 0.4)',
    description: 'Recta de Maniobra del Local (RML) trazada con pendiente SHR (Factor de Calor Sensible = Qs / Qt) desde el punto de diseño.',
    formula: 'SHR = Q_s / (Q_s + Q_l)  |  Pendiente: Δh/Δw = 2501/(1-SHR)',
    defaultParams: {
      shr: 0.75, // SHR = 0.75
      deltaT: 10, // Impulsión a 10°C por debajo de consigna
    },
    realWorldExamples: [
      {
        id: 'standard_office_shr',
        title: 'Edificio de Oficinas Típico (FCS / SHR = 0.75)',
        application: 'Cálculo de la Recta de Condición del Local en climatización terciaria',
        equipment: 'Cálculo psicrométrico de difusión para UTA / Climatizadora',
        badge: 'Oficinas Típico SHR = 0.75',
        description: 'Un 75% de la carga térmica del recinto es sensible (radiación solar, transmisión de fachadas, PCs, luces) y el 25% es latente (respiración y transpiración humana).',
        params: { shrTarget: 0.75, deltaTSupply: 10 },
        suggestedFromPoint: { tdb: 24.0, rh: 50.0, name: 'Consigna Confort Local (24°C, 50%)' },
        engineeringTip: 'Cualquier punto de impulsión debe situarse sobre esta recta de maniobra para compensar simultáneamente ambas cargas.',
      },
      {
        id: 'high_latent_shr',
        title: 'Restaurante / Sala de Eventos / Gimnasio (SHR = 0.60)',
        application: 'Locales con gran aglomeración de personas y alta producción de vapor',
        equipment: 'Sistema de climatización con capacidad deshumidificadora reforzada',
        badge: 'Alta Latencia SHR = 0.60',
        description: 'La elevada ocupación humana genera un 40% de carga latente, obligando a trazar una recta con gran inclinación vertical.',
        params: { shrTarget: 0.60, deltaTSupply: 9 },
        suggestedFromPoint: { tdb: 24.0, rh: 55.0, name: 'Sala Ocupada (24°C, 55%)' },
        engineeringTip: 'Requiere impulsar a menor temperatura de rocío del aparato (ADP más bajo) para condensar el exceso de humedad exhalada.',
      },
      {
        id: 'server_room_shr',
        title: 'Sala de Racks y Cuadros Eléctricos (SHR = 0.95)',
        application: 'Sala técnica sin ocupantes permanentes',
        equipment: 'Climatizador de aire de precisión',
        badge: 'Casi 100% Calor Sensible',
        description: 'Prácticamente no existe evaporación de agua. La recta de maniobra es casi horizontal.',
        params: { shrTarget: 0.95, deltaTSupply: 12 },
        suggestedFromPoint: { tdb: 26.0, rh: 45.0, name: 'Sala Servidores (26°C, 45%)' },
        engineeringTip: 'Evita ciclos innecesarios de deshumidificación y rehumidificación, logrando un EER estacional óptimo.',
      },
    ],
  },

  // 12. Humidificación de vapor
  {
    id: 'steam_humidification',
    label: 'Humidificación de vapor',
    category: 'humidity',
    categoryLabel: 'Humedad & Condensados',
    color: '#A855F7',
    badgeBg: 'rgba(168, 85, 247, 0.15)',
    badgeBorder: 'rgba(168, 85, 247, 0.4)',
    description: 'Inyección de vapor saturado a 100°C: proceso prácticamente isotermo (Tbs = cte, recta vertical hacia arriba).',
    formula: 'T_2 ≈ T_1  |  w_2 > w_1  |  h_2 = h_1 + Δw·2676 kJ/kg  |  m_vapor = m·Δw·3600',
    defaultParams: {
      targetW: 10.0, // g/kg
      steamRateKgH: 15, // 15 kg/h
    },
    realWorldExamples: [
      {
        id: 'hospital_steam_humid',
        title: 'Humectador Isotérmico en Quirófano / Hospital (w = 9.5 g/kg)',
        application: 'Control de humedad estéril de invierno según norma hospitalaria',
        equipment: 'Generador de vapor limpio por electrodos sumergidos o resistencias',
        badge: 'Vapor Estéril Isotérmico',
        description: 'Inyecta vapor seco a 100°C directamente en la corriente de impulsión. La humedad absoluta sube verticalmente sin enfriar el aire de la sala.',
        params: { targetWSteam: 9.5 },
        suggestedFromPoint: { tdb: 21.0, rh: 30.0, name: 'Aire Seco Invierno (21°C, 30%)' },
        engineeringTip: 'Al ser vapor saturado, el calor latente ya fue aportado externamente en el cilindro; por tanto, la temperatura seca apenas varía (+0.2°C).',
      },
      {
        id: 'cleanroom_steam',
        title: 'Control Anti-estática en Fabricación Electrónica (HR = 50%)',
        application: 'Sala limpia de microelectrónica y ensamblaje de semiconductores',
        equipment: 'Lanza de inyección de vapor de acero inoxidable sin goteo',
        badge: 'Anti-estática ESD',
        description: 'Previene descargas electrostáticas (ESD) destructivas para circuitos integrados elevando la HR de 25% a 50%.',
        params: { targetWSteam: 8.5 },
        suggestedFromPoint: { tdb: 22.0, rh: 25.0, name: 'Entrada Seca (22°C, 25%)' },
        engineeringTip: 'Una HR inferior al 40% dispara las tensiones estáticas por encima de 5.000 V en presencia de personal en movimiento.',
      },
    ],
  },

  // 13. Humidificación por agua
  {
    id: 'water_humidification',
    label: 'Humidificación por agua',
    category: 'humidity',
    categoryLabel: 'Humedad & Condensados',
    color: '#10B981',
    badgeBg: 'rgba(16, 185, 129, 0.15)',
    badgeBorder: 'rgba(16, 185, 129, 0.4)',
    description: 'Humidificación adiabática / lavador de agua (isentálpica, h = cte, Tbh = cte): el aire se enfría al evaporar agua líquida.',
    formula: 'h_2 ≈ h_1  |  T_bh,2 = T_bh,1  |  T_2 = T_1 - η·(T_1 - T_bh)  |  Efecto evaporativo',
    defaultParams: {
      efficiency: 0.85, // 85% washer efficiency
    },
    realWorldExamples: [
      {
        id: 'adiabatic_cooling_washer',
        title: 'Lavador Adiabático / Enfriamiento Evaporativo Directo (η = 85%)',
        application: 'Clima Cálido y Seco (ej. Madrid, Sevilla en verano)',
        equipment: 'Módulo evaporativo adiabático de celulosa / lavador con bomba de recirculación',
        badge: 'Enfriamiento Gratuito Isentálpico',
        description: 'El aire exterior cálido y seco (36°C, 22% HR) evapora agua líquida. Al no haber aporte térmico exterior, el calor latente se toma del propio aire, enfriándolo a 23°C.',
        params: { efficiencyWasher: 0.85 },
        suggestedFromPoint: { tdb: 36.0, rh: 22.0, name: 'Exterior Cálido Seco (36°C, 22%)' },
        engineeringTip: 'Proceso estrictamente isentálpico (h = cte): desciende a lo largo de la línea de entalpía hacia la temperatura de bulbo húmedo (Tbh). Consumo eléctrico: solo el ventilador y pequeña bomba.',
      },
      {
        id: 'printing_humidification',
        title: 'Humidificación en Imprenta / Industria Papelera (η = 65%)',
        application: 'Estabilidad dimensional del papel y evitar atascos por electricidad estática',
        equipment: 'Atomizador de agua a alta presión con toberas de acero inoxidable',
        badge: 'Control Papelera / Textil',
        description: 'Humecta el aire de la nave industrial manteniendo la estabilidad higrométrica de las bobinas de papel.',
        params: { efficiencyWasher: 0.65 },
        suggestedFromPoint: { tdb: 25.0, rh: 35.0, name: 'Ambiente Seco (25°C, 35%)' },
        engineeringTip: 'El agua debe ser desmineralizada por ósmosis inversa para evitar depósitos de cal en conductos y maquinaria de impresión.',
      },
    ],
  },

  // 14. Refrigeración
  {
    id: 'cooling',
    label: 'Refrigeración',
    category: 'thermal',
    categoryLabel: 'Cargas & Térmicas',
    color: '#0284C7',
    badgeBg: 'rgba(2, 132, 199, 0.15)',
    badgeBorder: 'rgba(2, 132, 199, 0.4)',
    description: 'Enfriamiento y deshumidificación en batería de agua fría o expansión directa con cálculo completo de cargas.',
    formula: 'Q_total = m·(h_1 - h_2)  |  Q_sensible = m·c_pa·(T_1 - T_2)  |  Q_latente = Q_t - Q_s',
    defaultParams: {
      targetTdb: 14, // 14°C leaving
      targetRh: 90,  // 90% RH leaving
    },
    realWorldExamples: [
      {
        id: 'standard_summer_cooling',
        title: 'Batería de Frío Climatizadora Estándar (14°C, 90% HR)',
        application: 'Tratamiento del aire de mezcla en ciclo de verano',
        equipment: 'Batería de agua fría 7/12°C con bandeja de acero inoxidable y separador de gotas',
        badge: 'Ciclo Verano Estándar',
        description: 'El aire entra a 28°C (55% HR) y se enfría por debajo del punto de rocío, saliendo a 14°C y 90% HR listo para la red de impulsión.',
        params: { targetTdbCooling: 14.0, targetRhCooling: 90 },
        suggestedFromPoint: { tdb: 28.0, rh: 55.0, name: 'Mezcla Entrada Batería (28°C, 55%)' },
        engineeringTip: 'El aire sale frío y casi saturado (85-95% HR). Al mezclarse con el aire del local en los difusores, la HR desciende hasta la consigna de confort (50%).',
      },
      {
        id: 'sensible_precooling',
        title: 'Pre-enfriamiento Sensible sin Condensación (20°C, 65% HR)',
        application: 'Recuperador de calor rotativo o batería de agua de torre en clima seco',
        equipment: 'Módulo de pre-refrigeración seca de alta eficiencia energética',
        badge: 'Enfriamiento Seco',
        description: 'Enfría el aire exterior cálido manteniéndose por encima del punto de rocío, sin gastar energía en condensar agua.',
        params: { targetTdbCooling: 20.0, targetRhCooling: 65 },
        suggestedFromPoint: { tdb: 32.0, rh: 32.0, name: 'Exterior Seco (32°C, 32%)' },
        engineeringTip: 'Ahorra hasta un 30% de potencia en la enfriadora principal al rebajar la carga térmica sensible previa a la batería deshumidificadora.',
      },
    ],
  },
];

export interface DaikinActionResult {
  actionMetadata: DaikinActionMetadata;
  fromPoint: StatePoint;
  toPoint: StatePoint;
  secondaryFromPoint?: StatePoint;
  processConnection: ProcessConnection;
  metrics: {
    qSensibleKw: number;
    qLatentKw: number;
    qTotalKw: number;
    qTotalTR: number;
    qTotalKcalH: number;
    shr: number;
    moistureExchangeKgH: number;
    condensateLH: number;
    condensateLDay: number;
    deltaTdb: number;
    deltaW_g: number;
    deltaH: number;
    deltaRh: number;
    volumeFlowM3h: number;
    massFlowKgS: number;
    specificSummary: string;
    calculationDetails: Array<{ label: string; value: string }>;
  };
}

/**
 * Execute a Daikin Psychrometric Action between points.
 * Either connects existing Point A -> Point B, or generates target Point B from action parameters.
 */
export function executeDaikinAction(
  actionType: DaikinActionType,
  fromPoint: StatePoint,
  options: {
    toPoint?: StatePoint | null;
    secondaryPoint?: StatePoint | null;
    params?: Record<string, any>;
    pressure?: number;
    volumeFlow?: number;
    customName?: string;
  }
): DaikinActionResult {
  const pressure = options.pressure || P_ATM_STANDARD;
  const meta = DAIKIN_ACTIONS_LIST.find((a) => a.id === actionType) || DAIKIN_ACTIONS_LIST[0];
  const params = { ...meta.defaultParams, ...(options.params || {}) };

  const specVol = fromPoint.v && fromPoint.v > 0.1 ? fromPoint.v : 0.835;
  const flowM3h = options.volumeFlow || fromPoint.volumeFlow || 3000;
  const mDot = flowM3h / (3600 * specVol); // kg/s dry air

  let targetTdb = fromPoint.tdb;
  let targetW = fromPoint.w;
  let calculationDetails: Array<{ label: string; value: string }> = [];
  let specificSummary = '';

  // Calculate destination StatePoint coordinates if given
  if (options.toPoint) {
    targetTdb = options.toPoint.tdb;
    targetW = options.toPoint.w;
    specificSummary = `Conexión directa entre ${fromPoint.name} y ${options.toPoint.name}`;
  } else {
    switch (actionType) {
      case 'mixed_air': {
        const p2 = options.secondaryPoint || fromPoint;
        const ratio = Math.max(0, Math.min(1, Number(params.mixingRatio || 30) / 100)); // fraction stream 1
        targetW = ratio * fromPoint.w + (1 - ratio) * p2.w;
        const hMixed = ratio * fromPoint.h + (1 - ratio) * p2.h;
        // Solve Tdb from enthalpy and humidity ratio
        targetTdb = (hMixed - 2501 * targetW) / (C_PA + 1.86 * targetW);
        specificSummary = `Mezcla con ${(ratio * 100).toFixed(0)}% ${fromPoint.name} y ${((1 - ratio) * 100).toFixed(0)}% ${p2.name}`;
        calculationDetails.push({ label: 'Proporción Corriente 1', value: `${(ratio * 100).toFixed(1)} %` });
        calculationDetails.push({ label: 'Entalpía Mezcla (h_M)', value: `${hMixed.toFixed(1)} kJ/kg` });
        break;
      }

      case 'heating': {
        const deltaT = Number(params.deltaT || 10);
        targetTdb = fromPoint.tdb + deltaT;
        targetW = fromPoint.w; // w = constant
        specificSummary = `Calefacción sensible con salto térmico de +${deltaT.toFixed(1)} °C`;
        calculationDetails.push({ label: 'Salto Térmico (ΔT)', value: `+${deltaT.toFixed(1)} °C` });
        calculationDetails.push({ label: 'Humedad Específica (w)', value: `${(targetW * 1000).toFixed(2)} g/kg (cte)` });
        break;
      }

      case 'heating_capacity': {
        const capKw = Number(params.capacityKw || 15);
        const deltaT = capKw / (mDot * C_PA);
        targetTdb = fromPoint.tdb + deltaT;
        targetW = fromPoint.w;
        const waterFlowLh = (capKw * 3600) / (4.186 * 10); // ΔT_water = 10°C
        specificSummary = `Potencia térmica aportada de ${capKw.toFixed(1)} kW (+${deltaT.toFixed(1)} °C)`;
        calculationDetails.push({ label: 'Capacidad Calefacción', value: `${capKw.toFixed(2)} kW` });
        calculationDetails.push({ label: 'Caudal agua (ΔT=10°C)', value: `${waterFlowLh.toFixed(0)} L/h` });
        break;
      }

      case 'cooling_capacity': {
        const capKw = Number(params.capacityKw || 25);
        const shr = Math.max(0.3, Math.min(1.0, Number(params.shr || 0.75)));
        const qSensible = capKw * shr;
        const deltaT = qSensible / (mDot * C_PA);
        targetTdb = Math.max(8, fromPoint.tdb - deltaT);
        const qLatent = capKw * (1 - shr);
        const deltaW = qLatent / (mDot * 2501);
        targetW = Math.max(0.002, fromPoint.w - deltaW);
        specificSummary = `Potencia frigorífica de ${capKw.toFixed(1)} kW (${UnitConvert.kWToTR(capKw).toFixed(2)} TR), SHR = ${shr.toFixed(2)}`;
        calculationDetails.push({ label: 'Capacidad Frigorífica', value: `${capKw.toFixed(2)} kW (${UnitConvert.kWToTR(capKw).toFixed(2)} TR)` });
        calculationDetails.push({ label: 'Fracción Sensible (SHR)', value: `${shr.toFixed(2)}` });
        break;
      }

      case 'condensate': {
        const targetRh = Number(params.targetRh || 90);
        targetTdb = Math.max(8, fromPoint.tdb - 8);
        targetW = getWFromTdbRh(targetTdb, targetRh, pressure);
        const condLh = mDot * Math.max(0, fromPoint.w - targetW) * 3600;
        specificSummary = `Condensación de ${condLh.toFixed(2)} L/h (${(condLh * 24).toFixed(1)} Litros/día)`;
        calculationDetails.push({ label: 'Caudal de Condensados', value: `${condLh.toFixed(2)} L/h` });
        calculationDetails.push({ label: 'Producción 24h', value: `${(condLh * 24).toFixed(0)} L/día` });
        break;
      }

      case 'connect': {
        targetTdb = fromPoint.tdb + 5;
        targetW = fromPoint.w;
        specificSummary = 'Conexión directa psicrométrica';
        break;
      }

      case 'discharge': {
        const dP = Number(params.pressurePa || 300);
        const eff = Number(params.efficiency || 0.65);
        const rho = fromPoint.rho || 1.2;
        const deltaTFan = dP / (eff * rho * 1006);
        targetTdb = fromPoint.tdb + deltaTFan;
        targetW = fromPoint.w;
        const fanPowerW = (flowM3h * dP) / (3600 * eff);
        specificSummary = `Calentamiento por ventilador de impulsión: +${deltaTFan.toFixed(2)} °C (ΔP=${dP} Pa)`;
        calculationDetails.push({ label: 'Salto térmico ventilador', value: `+${deltaTFan.toFixed(2)} °C` });
        calculationDetails.push({ label: 'Potencia disipada al aire', value: `${(fanPowerW / 1000).toFixed(2)} kW` });
        break;
      }

      case 'dehumidification': {
        const targetWG = Number(params.targetW || 6.5);
        targetW = targetWG / 1000;
        if (params.mode === 'desiccant') {
          // Desiccant / chemical isenthalpic dehumidification (h = constant, T rises)
          const h1 = fromPoint.h;
          targetTdb = (h1 - 2501 * targetW) / (C_PA + 1.86 * targetW);
          specificSummary = `Deshumidificación por rotor desecante isentálpico (h=cte) hasta ${targetWG.toFixed(1)} g/kg`;
        } else {
          // Cooling dehumidification
          targetTdb = Math.max(10, fromPoint.tdb - 6);
          specificSummary = `Deshumidificación por condensación hasta ${targetWG.toFixed(1)} g/kg`;
        }
        calculationDetails.push({ label: 'Humedad final (w_2)', value: `${targetWG.toFixed(2)} g/kg` });
        break;
      }

      case 'cool_to_saturation': {
        // Cool sensibly until dew point
        targetTdb = fromPoint.tdp;
        targetW = fromPoint.w;
        const qSensible = mDot * C_PA * (fromPoint.tdb - fromPoint.tdp);
        specificSummary = `Enfriamiento sensible hasta saturación (T_pr = ${fromPoint.tdp.toFixed(1)} °C, HR = 100%)`;
        calculationDetails.push({ label: 'Punto de Rocío (T_pr)', value: `${fromPoint.tdp.toFixed(1)} °C` });
        calculationDetails.push({ label: 'Potencia Sensible hasta rocío', value: `${qSensible.toFixed(2)} kW` });
        break;
      }

      case 'bypass_factor': {
        const adp = Number(params.adp || 10.0);
        const bf = Math.max(0.01, Math.min(0.5, Number(params.bypassFactor || 0.10)));
        const wAdp = getSaturationHumidityRatio(adp, pressure);
        targetTdb = adp + bf * (fromPoint.tdb - adp);
        targetW = wAdp + bf * (fromPoint.w - wAdp);
        specificSummary = `Batería de Climatización con ADP=${adp.toFixed(1)} °C y Factor Bypass BF=${(bf * 100).toFixed(0)}%`;
        calculationDetails.push({ label: 'Punto Rocío Aparato (ADP)', value: `${adp.toFixed(1)} °C` });
        calculationDetails.push({ label: 'Factor Bypass (BF)', value: `${(bf * 100).toFixed(1)} % (CF = ${((1 - bf) * 100).toFixed(1)}%)` });
        break;
      }

      case 'sensible_heat_ratio': {
        const shr = Math.max(0.3, Math.min(1.0, Number(params.shr || 0.75)));
        const deltaT = Number(params.deltaT || 10);
        targetTdb = Math.max(10, fromPoint.tdb - deltaT);
        // Δh = Cpa * ΔT / SHR
        const deltaH = (C_PA * deltaT) / shr;
        const targetH = fromPoint.h - deltaH;
        // Solve targetW from targetTdb and targetH
        targetW = Math.max(0.002, (targetH - C_PA * targetTdb) / (2501 + 1.86 * targetTdb));
        specificSummary = `Recta de maniobra del local con SHR = ${shr.toFixed(2)} (ΔT impulsión = -${deltaT.toFixed(1)} °C)`;
        calculationDetails.push({ label: 'Factor Calor Sensible (SHR)', value: `${shr.toFixed(2)}` });
        calculationDetails.push({ label: 'Salto Térmico Impulsión', value: `-${deltaT.toFixed(1)} °C` });
        break;
      }

      case 'steam_humidification': {
        const targetWG = Number(params.targetW || 10.0);
        targetW = Math.max(fromPoint.w, targetWG / 1000);
        targetTdb = fromPoint.tdb + 0.2; // nearly isothermal (+0.2°C from steam enthalpy)
        const steamFlowKgH = mDot * (targetW - fromPoint.w) * 3600;
        const boilerKw = (steamFlowKgH * 2676) / 3600;
        specificSummary = `Inyección de vapor a 100°C: +${((targetW - fromPoint.w) * 1000).toFixed(2)} g/kg (${steamFlowKgH.toFixed(2)} kg/h vapor)`;
        calculationDetails.push({ label: 'Caudal Vapor Inyectado', value: `${steamFlowKgH.toFixed(2)} kg/h` });
        calculationDetails.push({ label: 'Potencia Caldera Eléctrica', value: `${boilerKw.toFixed(2)} kW` });
        break;
      }

      case 'water_humidification': {
        const eff = Math.max(0.3, Math.min(0.98, Number(params.efficiency || 0.85)));
        // Isenthalpic: Tdb drops towards wet bulb
        targetTdb = fromPoint.tdb - eff * (fromPoint.tdb - fromPoint.twb);
        const h1 = fromPoint.h;
        targetW = Math.max(fromPoint.w, (h1 - C_PA * targetTdb) / (2501 + 1.86 * targetTdb));
        const waterEvapLH = mDot * (targetW - fromPoint.w) * 3600;
        const coolingKw = mDot * C_PA * (fromPoint.tdb - targetTdb);
        specificSummary = `Lavador de agua (adiabático h=cte, η=${(eff * 100).toFixed(0)}%): -${(fromPoint.tdb - targetTdb).toFixed(1)} °C de enfriamiento evaporativo`;
        calculationDetails.push({ label: 'Eficiencia de Saturación (η)', value: `${(eff * 100).toFixed(1)} %` });
        calculationDetails.push({ label: 'Enfriamiento Evaporativo', value: `${coolingKw.toFixed(2)} kW sensibles` });
        calculationDetails.push({ label: 'Consumo de Agua Evaporada', value: `${waterEvapLH.toFixed(2)} L/h` });
        break;
      }

      case 'cooling': {
        targetTdb = Number(params.targetTdb || Math.max(8, fromPoint.tdb - 10));
        const targetRh = Number(params.targetRh || 90);
        const wsAtTarget = getSaturationHumidityRatio(targetTdb, pressure);
        const wAtRh = getWFromTdbRh(targetTdb, targetRh, pressure);
        targetW = Math.min(fromPoint.w, Math.min(wsAtTarget, wAtRh));
        specificSummary = `Enfriamiento en batería hasta ${targetTdb.toFixed(1)} °C y ${targetRh.toFixed(0)}% HR`;
        calculationDetails.push({ label: 'Temperatura de Salida', value: `${targetTdb.toFixed(1)} °C` });
        calculationDetails.push({ label: 'Humedad Relativa Salida', value: `${targetRh.toFixed(0)} %` });
        break;
      }
    }
  }

  // Ensure target point is within physical boundaries
  const ws = getSaturationHumidityRatio(targetTdb, pressure);
  targetW = Math.max(0.0005, Math.min(ws, targetW));

  // Build resolved target StatePoint
  const resolvedToPoint: StatePoint = options.toPoint
    ? options.toPoint
    : solveStatePoint(
        {
          mode: 'tdb_w',
          tdb: targetTdb,
          w: targetW,
        },
        pressure,
        {
          id: `pt-${Date.now()}`,
          name: options.customName || `${meta.label.slice(0, 8)} (${targetTdb.toFixed(1)}°C)`,
          color: meta.color,
          volumeFlow: flowM3h,
          massFlow: mDot,
        }
      );

  // Thermodynamic transfer rates
  const deltaT = resolvedToPoint.tdb - fromPoint.tdb;
  const deltaW = resolvedToPoint.w - fromPoint.w;
  const deltaH = resolvedToPoint.h - fromPoint.h;
  const deltaRh = resolvedToPoint.rh - fromPoint.rh;

  const qSensible = mDot * C_PA * deltaT;
  const qTotal = mDot * deltaH;
  const qLatent = qTotal - qSensible;

  let shr = 1.0;
  if (Math.abs(qTotal) > 0.01) {
    shr = Math.abs(qSensible) / (Math.abs(qSensible) + Math.abs(qLatent));
  }

  const moistureRateKgH = mDot * deltaW * 3600;
  const condensateLH = moistureRateKgH < 0 ? Math.abs(moistureRateKgH) : 0;
  const qTotalTR = UnitConvert.kWToTR(Math.abs(qTotal));
  const qTotalKcalH = Math.abs(qTotal) * 859.845;

  // Build process connection
  const processConnection: ProcessConnection = {
    id: `proc-daikin-${Date.now()}`,
    name: `${meta.label}: ${fromPoint.name} → ${resolvedToPoint.name}`,
    type: actionType,
    fromPointId: fromPoint.id,
    toPointId: resolvedToPoint.id,
    secondaryFromPointId: options.secondaryPoint?.id,
    mixingRatio: params.mixingRatio ? Number(params.mixingRatio) / 100 : undefined,
    bypassFactor: params.bypassFactor ? Number(params.bypassFactor) : undefined,
    adp: params.adp ? Number(params.adp) : undefined,
    color: meta.color,
    volumeFlow: flowM3h,
    massFlow: mDot,
    qSensible,
    qLatent,
    qTotal,
    moistureExchange: moistureRateKgH,
    shr,
    daikinAction: actionType,
    daikinLabel: meta.label,
    daikinDetails: {
      actionLabel: meta.label,
      description: specificSummary || meta.description,
      formula: meta.formula,
      specificMetrics: {
        'Q Total': `${Math.abs(qTotal).toFixed(2)} kW (${qTotalTR.toFixed(2)} TR)`,
        'Q Sensible': `${qSensible.toFixed(2)} kW`,
        'Q Latente': `${qLatent.toFixed(2)} kW`,
        SHR: shr.toFixed(2),
        'ΔT Salto': `${deltaT > 0 ? '+' : ''}${deltaT.toFixed(1)} °C`,
        'Δw Humedad': `${deltaW > 0 ? '+' : ''}${(deltaW * 1000).toFixed(2)} g/kg`,
        'Condensados': `${condensateLH.toFixed(2)} L/h`,
      },
    },
  };

  return {
    actionMetadata: meta,
    fromPoint,
    toPoint: resolvedToPoint,
    secondaryFromPoint: options.secondaryPoint || undefined,
    processConnection,
    metrics: {
      qSensibleKw: qSensible,
      qLatentKw: qLatent,
      qTotalKw: qTotal,
      qTotalTR,
      qTotalKcalH,
      shr,
      moistureExchangeKgH: moistureRateKgH,
      condensateLH,
      condensateLDay: condensateLH * 24,
      deltaTdb: deltaT,
      deltaW_g: deltaW * 1000,
      deltaH,
      deltaRh,
      volumeFlowM3h: flowM3h,
      massFlowKgS: mDot,
      specificSummary,
      calculationDetails,
    },
  };
}
