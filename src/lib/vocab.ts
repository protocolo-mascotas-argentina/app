import type { Kind, Sex, Species, Status, YNU } from './types';

export const KIND: Record<Kind, string> = { L: 'Perdido', F: 'Encontrado', S: 'Visto' };
/** Badge text for a post's type, as misionmascota.org labels its posts. */
export const KIND_TAG: Record<Kind, string> = { L: 'Se busca', F: 'En tránsito', S: 'Avistaje' };
export const KIND_VERB: Record<Kind, string> = { L: 'Se perdió', F: 'Lo encontraron', S: 'Lo vieron' };
export const KIND_CAPTION: Record<Kind, string> = {
  L: 'Tu mascota se perdió y la estás buscando.',
  F: 'Encontraste una mascota suelta y la estás reteniendo en tránsito para ayudarla a volver con su familia.',
  S: 'Viste una mascota suelta en la calle y no la podés retener, pero querés aportar información útil a la familia que la esté buscando.',
};
export const STATUS: Record<Status, string> = { A: 'Activo', R: 'Reunido', E: 'Expirado', I: 'Cerrado' };
export const SPECIES: Record<Species, string> = { D: 'Perro', C: 'Gato' };
export const SEX: Record<Sex, string> = { M: 'Macho', F: 'Hembra', U: 'No sé' };
export const SIZE: Record<number, string> = { 1: 'Mini', 2: 'Pequeño', 3: 'Mediano', 4: 'Grande', 5: 'Gigante' };
export const COAT: Record<number, string> = { 0: 'Sin pelo', 1: 'Corto', 2: 'Medio', 3: 'Largo' };
export const PATTERN: Record<string, string> = {
  S: 'Sólido', B: 'Bicolor', T: 'Tricolor', A: 'Atigrado', M: 'Manchado', P: 'Moteado', C: 'Carey', I: 'Siamés',
};

/**
 * Coat palette as misionmascota.org has it (config/animals.php + biz.color_labels), with the
 * match-API code for each colour. Naranja is cats only and the match API has no code for it.
 */
export const COLORS: { hex: string; name: string; code?: string; cats?: true }[] = [
  { hex: '#000000', name: 'Negro', code: 'black' },
  { hex: '#FFFFFF', name: 'Blanco', code: 'white' },
  { hex: '#FFFDD0', name: 'Crema', code: 'cream' },
  { hex: '#E5AA70', name: 'Arena / Beige', code: 'fawn' },
  { hex: '#FFD700', name: 'Marrón Dorado', code: 'golden' },
  { hex: '#B5651D', name: 'Marrón Madera', code: 'light_brown' },
  { hex: '#654321', name: 'Marrón Chocolate', code: 'dark_brown' },
  { hex: '#A52A2A', name: 'Marrón Rojizo', code: 'reddish_brown' },
  { hex: '#808080', name: 'Gris', code: 'gray' },
  { hex: '#C0C0C0', name: 'Plata', code: 'silver' },
  { hex: '#8099B2', name: 'Azul Grisáceo', code: 'blue_gray' },
  { hex: '#FFA500', name: 'Naranja', cats: true },
];
export const colorsFor = (sp: Species) => COLORS.filter((c) => !c.cats || sp === 'C');
/** Sizes offered per species: cats are never mini or giant. */
export const SIZES_FOR: Record<Species, number[]> = { D: [1, 2, 3, 4, 5], C: [2, 3, 4] };
export const COLOR_BY_HEX = new Map(COLORS.map((c) => [c.hex, c]));

/** MEIDAM-AR palette_eyes. */
export const EYE_COLORS: { hex: string; name: string }[] = [
  { hex: '#5A3C28', name: 'Marrón oscuro' },
  { hex: '#C58E55', name: 'Marrón claro / Ámbar' },
  { hex: '#997C57', name: 'Avellana' },
  { hex: '#81878B', name: 'Gris' },
  { hex: '#6B8E23', name: 'Verde oliva' },
  { hex: '#6495ED', name: 'Azul cielo' },
];
export const EYE_BY_HEX = new Map(EYE_COLORS.map((c) => [c.hex, c.name]));

/** MEIDAM-AR palette_collar. */
export const COLLAR_COLORS: { hex: string; name: string }[] = [
  { hex: '#000000', name: 'Negro' }, { hex: '#FFFFFF', name: 'Blanco' }, { hex: '#FF0000', name: 'Rojo' },
  { hex: '#00FF00', name: 'Verde' }, { hex: '#0000FF', name: 'Azul' }, { hex: '#FFFF00', name: 'Amarillo' },
  { hex: '#FFA500', name: 'Naranja' }, { hex: '#800080', name: 'Púrpura' }, { hex: '#00FFFF', name: 'Cian' },
  { hex: '#FFC0CB', name: 'Rosa' }, { hex: '#808080', name: 'Gris' }, { hex: '#800000', name: 'Granate' },
  { hex: '#008000', name: 'Verde oscuro' }, { hex: '#000080', name: 'Azul marino' }, { hex: '#FFD700', name: 'Dorado' },
  { hex: '#A52A2A', name: 'Marrón' },
];
export const COLLAR_BY_HEX = new Map(COLLAR_COLORS.map((c) => [c.hex, c.name]));

export const YNU_LABEL: Record<YNU, string> = { Y: 'Sí', N: 'No', U: 'No sé' };
export const TAIL: Record<number, string> = { 1: 'Con cola (natural)', 0: 'Sin cola (cortada)' };

/** Age in whole years on a given day (YYYY-MM-DD), from a date of birth. */
export function yearsOld(dob: string, on: string): number {
  const [y1, m1, d1] = dob.split('-').map(Number);
  const [y2, m2, d2] = on.split('-').map(Number);
  return y2 - y1 - (m2 < m1 || (m2 === m1 && d2 < d1) ? 1 : 0);
}

/** Approximate date of birth for "about n years old" on a given day: n and a half years before, so it reads n for a while. */
export function dobForAge(years: number, on: string): string {
  const d = new Date(on + 'T12:00:00Z');
  d.setUTCMonth(d.getUTCMonth() - Math.round(years * 12) - 6);
  return d.toISOString().slice(0, 10);
}

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** A day (YYYY-MM-DD) in full, "domingo 6 de diciembre de 2026": spelled out so a wrong date is easy to notice. */
export function longDate(d: string): string {
  const [y, m, n] = d.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, n)).getUTCDay();
  return `${WEEKDAYS[wd]} ${n} de ${MONTHS[m - 1]} de ${y}`;
}

/** How long before `on` a day was: hoy, ayer, anteayer, hace 5 días, hace 3 semanas, hace 2 meses, hace 1 año. */
export function agoText(d: string, on: string): string {
  const days = Math.round((Date.parse(on) - Date.parse(d)) / 86400000);
  if (days < 0) return days === -1 ? 'mañana' : `dentro de ${-days} días`;
  if (days <= 2) return ['hoy', 'ayer', 'anteayer'][days];
  const [n, unit] = days < 14 ? [days, 'día'] : days < 60 ? [Math.floor(days / 7), 'semana'] : days < 365 ? [Math.floor(days / 30), 'mes'] : [Math.floor(days / 365), 'año'];
  return `hace ${n} ${n === 1 ? unit : unit === 'mes' ? 'meses' : unit + 's'}`;
}

export const PROVINCES = [
  'Ciudad Autónoma de Buenos Aires', 'Buenos Aires', 'Catamarca', 'Chaco', 'Chubut', 'Córdoba', 'Corrientes',
  'Entre Ríos', 'Formosa', 'Jujuy', 'La Pampa', 'La Rioja', 'Mendoza', 'Misiones', 'Neuquén', 'Río Negro', 'Salta',
  'San Juan', 'San Luis', 'Santa Cruz', 'Santa Fe', 'Santiago del Estero', 'Tierra del Fuego', 'Tucumán',
];

export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Spanish colour names as misionmascota.org writes them ("Blanco, Plata") to palette hex. */
const NAME_TO_HEX: Record<string, string> = {
  negro: '#000000', blanco: '#FFFFFF', crema: '#FFFDD0', arena: '#E5AA70', beige: '#E5AA70', 'arena/beige': '#E5AA70',
  dorado: '#FFD700', 'marron dorado': '#FFD700', 'marron madera': '#B5651D', marron: '#B5651D', 'marron claro': '#B5651D',
  chocolate: '#654321', 'marron chocolate': '#654321', 'marron oscuro': '#654321', rojizo: '#A52A2A',
  'marron rojizo': '#A52A2A', naranja: '#FFA500', gris: '#808080', plata: '#C0C0C0', 'azul grisaceo': '#8099B2', azul: '#8099B2',
};
export function colorNamesToHex(names: string | null | undefined): string[] {
  if (!names) return [];
  const out: string[] = [];
  for (const raw of names.split(/[,;]| y /)) {
    const hex = NAME_TO_HEX[fold(raw).replace(/\s*\/\s*/g, '/')]; // the site writes "Arena / Beige"
    if (hex) out.push(hex); // repeats kept: "Blanco, Arena, Blanco" means mostly white
  }
  return out.slice(0, 3);
}

/** Translation of the reasons misionmascota.org's match engine returns in English. */
export function reasonEs(r: string): string {
  return r
    .replace(/^same size$/, 'mismo tamaño')
    .replace(/^similar size$/, 'tamaño parecido')
    .replace(/^repost from Instagram$/, 'publicado en Instagram')
    .replace(/^same sex$/, 'mismo sexo')
    .replace(/^same province$/, 'misma provincia')
    .replace(/^same breed$/, 'misma raza')
    .replace(/^same coat length$/, 'mismo largo de pelo')
    .replace(/^same day$/, 'mismo día')
    .replace(/^same city$/, 'misma localidad')
    .replace(/^shares coat colou?r: /, 'comparte color: ')
    .replace(/^(\d+) days? apart$/, '$1 días de diferencia')
    .replace(/^([\d.]+) km away$/, 'a $1 km');
}
