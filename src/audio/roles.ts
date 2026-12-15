/** Papéis possíveis de cada stem (faixa). */
export type StemRole = 'voz' | 'bateria' | 'baixo' | 'guitarra' | 'teclado' | 'outros';

export interface RoleInfo {
  id: StemRole;
  label: string;
  short: string;
  /** Cor de destaque do canal no mixer (classes Tailwind). */
  color: string;
  /** Cor do medidor (hex, usado no canvas/inline style). */
  hex: string;
}

export const ROLES: readonly RoleInfo[] = [
  { id: 'voz', label: 'Voz Guia', short: 'VOZ', color: 'text-amber-300', hex: '#fcd34d' },
  { id: 'bateria', label: 'Bateria', short: 'BAT', color: 'text-rose-300', hex: '#fda4af' },
  { id: 'baixo', label: 'Baixo', short: 'BX', color: 'text-sky-300', hex: '#7dd3fc' },
  { id: 'guitarra', label: 'Guitarra/Violão', short: 'GTR', color: 'text-orange-300', hex: '#fdba74' },
  { id: 'teclado', label: 'Teclado', short: 'TEC', color: 'text-emerald-300', hex: '#6ee7b7' },
  { id: 'outros', label: 'Outros', short: 'OUT', color: 'text-zinc-300', hex: '#d4d4d8' },
];

export function roleInfo(role: StemRole): RoleInfo {
  return ROLES.find((r) => r.id === role) ?? (ROLES[5] as RoleInfo);
}

/** Sugere o papel a partir do nome do arquivo (ex.: saída do Demucs: vocals.wav, drums.wav…). */
export function guessRole(fileName: string): StemRole {
  const n = fileName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (/voc|voz|vox|guia|vocal|lead|cant/.test(n)) return 'voz';
  if (/drum|bat|perc|kick|snare/.test(n)) return 'bateria';
  if (/bass|baixo|bx/.test(n)) return 'baixo';
  if (/guit|gtr|viol|acoust/.test(n)) return 'guitarra';
  if (/piano|key|tecl|synth|pad|organ/.test(n)) return 'teclado';
  return 'outros';
}
