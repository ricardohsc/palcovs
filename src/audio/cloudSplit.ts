/**
 * Cliente da separação por IA na nuvem (/api/separate -> Replicate Demucs htdemucs_6s).
 * Retorna os 6 stems reais (Voz Guia, Bateria, Baixo, Guitarra, Teclado e Outros) em MP3
 * prontos para salvar offline no IndexedDB.
 */
import type { StemRole } from './roles';
import type { NewStem } from '../storage/db';

export const CLOUD_MAX_BYTES = 4_200_000; // limite seguro para o corpo da função serverless da Vercel

const STEM_MAP: { key: string; role: StemRole; label: string }[] = [
  { key: 'vocals', role: 'voz', label: 'Voz Guia (IA)' },
  { key: 'drums', role: 'bateria', label: 'Bateria (IA)' },
  { key: 'bass', role: 'baixo', label: 'Baixo (IA)' },
  { key: 'guitar', role: 'guitarra', label: 'Guitarra / Violão (IA)' },
  { key: 'piano', role: 'teclado', label: 'Teclado / Piano (IA)' },
  { key: 'other', role: 'outros', label: 'Outros / Metais (IA)' },
];

export async function checkCloudAiAvailable(): Promise<boolean> {
  try {
    const res = await fetch('/api/separate?action=status', { cache: 'no-store' });
    if (!res.ok) return false;
    const data = (await res.json()) as { configured?: boolean };
    return Boolean(data.configured);
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function separateWithCloudAi(
  file: File,
  onProgress?: (pct: number, label: string) => void,
): Promise<NewStem[]> {
  if (file.size > CLOUD_MAX_BYTES) {
    throw new Error(
      `O arquivo tem ${(file.size / 1024 / 1024).toFixed(1)} MB. O limite de upload na nuvem é 4,2 MB (use MP3 128 kbps ou menor).`,
    );
  }

  onProgress?.(10, 'Enviando MP3 para o servidor de IA (Demucs)…');
  const startRes = await fetch('/api/separate?action=start', {
    method: 'POST',
    headers: {
      'Content-Type': file.type || 'audio/mpeg',
      'X-Filename': encodeURIComponent(file.name),
    },
    body: file,
  });

  const startData = (await startRes.json()) as { id?: string; error?: string };
  if (!startRes.ok || !startData.id) {
    throw new Error(startData.error ?? `Erro ao iniciar IA (HTTP ${startRes.status}).`);
  }

  const predId = startData.id;
  let output: Record<string, string | null> | null = null;

  // Faz polling a cada 2,5 s (até ~3 minutos)
  for (let attempt = 0; attempt < 72; attempt++) {
    const pct = Math.min(72, 18 + attempt * 3);
    onProgress?.(pct, 'IA separando 6 instrumentos em GPU (Demucs htdemucs_6s)…');
    await sleep(2500);

    const pollRes = await fetch(`/api/separate?action=poll&id=${encodeURIComponent(predId)}`, {
      cache: 'no-store',
    });
    const pollData = (await pollRes.json()) as {
      status?: string;
      output?: Record<string, string | null> | null;
      error?: string | null;
    };

    if (!pollRes.ok) {
      throw new Error(pollData.error ?? `Erro ao consultar IA (HTTP ${pollRes.status}).`);
    }
    if (pollData.status === 'succeeded' && pollData.output) {
      output = pollData.output;
      break;
    }
    if (pollData.status === 'failed' || pollData.status === 'canceled') {
      throw new Error(pollData.error ?? 'A separação por IA falhou na Replicate.');
    }
  }

  if (!output) {
    throw new Error('Tempo limite excedido aguardando a IA. Tente novamente.');
  }

  // Baixa os 6 stems MP3 gerados e salva localmente no IndexedDB
  const stems: NewStem[] = [];
  const entries = STEM_MAP.filter((s) => Boolean(output?.[s.key]));
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const url = output[entry.key]!;
    onProgress?.(
      75 + Math.round(((i + 1) / entries.length) * 23),
      `Baixando ${entry.label} (${i + 1}/${entries.length})…`,
    );
    const dl = await fetch(`/api/separate?action=download&url=${encodeURIComponent(url)}`);
    if (!dl.ok) throw new Error(`Falha ao baixar faixa ${entry.label}.`);
    const blob = await dl.blob();
    stems.push({ role: entry.role, name: entry.label, blob });
  }

  if (stems.length === 0) {
    throw new Error('A IA não retornou nenhuma faixa de áudio.');
  }

  onProgress?.(100, '6 instrumentos separados com sucesso!');
  return stems;
}
