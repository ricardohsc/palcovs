import type { KaraokeSummary } from '../audio/karaokeScorer';
import { RotateCcwIcon, XIcon } from './Icons';

interface KaraokeScoreModalProps {
  songTitle: string;
  summary: KaraokeSummary;
  onSingAgain: () => void;
  onClose: () => void;
}

/**
 * Placar final exibido automaticamente ao terminar de cantar uma música no modo "Cantar com Nota".
 */
export function KaraokeScoreModal({
  songTitle,
  summary,
  onSingAgain,
  onClose,
}: KaraokeScoreModalProps) {
  const scoreColor =
    summary.score >= 85
      ? 'text-emerald-400'
      : summary.score >= 65
        ? 'text-amber-400'
        : 'text-rose-400';

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Resultado da sua apresentação"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-zinc-900 p-6 text-center ring-1 ring-amber-500/40 shadow-2xl">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <XIcon size={20} />
          </button>
        </div>

        <p className="text-xs font-bold uppercase tracking-widest text-amber-400">
          Nota da Apresentação
        </p>
        <h2 className="mt-1 truncate text-lg font-extrabold text-white">{songTitle}</h2>

        {/* Nota gigante 0-100 */}
        <div className="my-5 flex flex-col items-center">
          <div className={`tabular-nums text-7xl font-black leading-none ${scoreColor}`}>
            {summary.score}
          </div>
          <span className="mt-1 text-xs font-semibold text-zinc-400">de 100 pontos</span>

          {/* Estrelas */}
          <div className="mt-3 flex items-center gap-1.5 text-2xl" aria-label={`${summary.stars} de 5 estrelas`}>
            {[1, 2, 3, 4, 5].map((n) => (
              <span
                key={n}
                className={n <= summary.stars ? 'text-amber-400' : 'text-zinc-700'}
              >
                ★
              </span>
            ))}
          </div>
        </div>

        <p className="text-base font-extrabold text-white">{summary.title}</p>
        <p className="mt-1 text-xs text-zinc-400">{summary.message}</p>

        {/* Detalhes */}
        <div className="mt-5 grid grid-cols-3 gap-2 rounded-xl bg-zinc-950 p-3 ring-1 ring-zinc-800">
          <div>
            <div className="tabular-nums text-lg font-bold text-white">{summary.pitchScore}%</div>
            <div className="text-[11px] text-zinc-400">Afinação</div>
          </div>
          <div>
            <div className="tabular-nums text-lg font-bold text-white">{summary.perfectRate}%</div>
            <div className="text-[11px] text-zinc-400">Perfeitas</div>
          </div>
          <div>
            <div className="tabular-nums text-lg font-bold text-white">{summary.presenceScore}%</div>
            <div className="text-[11px] text-zinc-400">Presença</div>
          </div>
        </div>

        <div className="mt-5 flex gap-2">
          <button
            type="button"
            onClick={onSingAgain}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 text-sm font-extrabold text-zinc-950 hover:bg-amber-400"
          >
            <RotateCcwIcon size={16} />
            Cantar de Novo
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-zinc-800 px-4 py-3 text-sm font-bold text-zinc-200 hover:bg-zinc-700"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
