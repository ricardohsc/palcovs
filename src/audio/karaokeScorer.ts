/**
 * Avaliador de canto (Modo Karaokê com Nota 0–100) via microfone do aparelho.
 *
 * Captura o microfone com cancelamento de eco (`echoCancellation: true`) para reduzir o vazamento
 * da caixa de som, detecta a afinação em tempo real (YIN) e compara com a melodia da Voz Guia
 * (já ajustada pela transposição atual de tom!).
 */
import { engine } from './engine';
import { detectPitch, pitchClassDistance, signedPitchOffset } from './pitchDetect';

export interface KaraokeSummary {
  /** Nota final de 0 a 100. */
  score: number;
  /** Nota de afinação (0–100). */
  pitchScore: number;
  /** Porcentagem de presença vocal nos trechos cantados (0–100). */
  presenceScore: number;
  /** Porcentagem de quadros perfeitos (dentro de 0,6 semitom). */
  perfectRate: number;
  /** Segundos cantados detectados. */
  sangSeconds: number;
  stars: 1 | 2 | 3 | 4 | 5;
  title: string;
  message: string;
}

export interface KaraokeState {
  active: boolean;
  error: string | null;
  liveScore: number;
  /** Diferença em semitons (−6..+6) para o afinador visual; null quando em silêncio. */
  pitchOffset: number | null;
  feedback: 'Perfeito!' | 'Ótimo!' | 'Quase lá' | 'Fora do tom' | 'Cante no microfone…';
  micLevel: number;
  sangSeconds: number;
  comparedFrames: number;
}

const INITIAL: KaraokeState = {
  active: false,
  error: null,
  liveScore: 0,
  pitchOffset: null,
  feedback: 'Cante no microfone…',
  micLevel: 0,
  sangSeconds: 0,
  comparedFrames: 0,
};

type Listener = () => void;

class KaraokeScorer {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private buf: Float32Array<ArrayBuffer> = new Float32Array(2048);
  private timer: number | null = null;
  private state: KaraokeState = INITIAL;
  private listeners = new Set<Listener>();

  // Acumuladores da sessão atual
  private scoreSum = 0;
  private comparedFrames = 0;
  private perfectFrames = 0;
  private guideVoicedFrames = 0;
  private sangOnGuideFrames = 0;
  private sangFrames = 0;

  getState = (): KaraokeState => this.state;

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private setState(patch: Partial<KaraokeState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  resetSession(): void {
    this.scoreSum = 0;
    this.comparedFrames = 0;
    this.perfectFrames = 0;
    this.guideVoicedFrames = 0;
    this.sangOnGuideFrames = 0;
    this.sangFrames = 0;
    this.setState({
      liveScore: 0,
      pitchOffset: null,
      feedback: 'Cante no microfone…',
      sangSeconds: 0,
      comparedFrames: 0,
    });
  }

  async start(): Promise<boolean> {
    if (this.state.active) return true;
    this.resetSession();
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Este navegador não suporta acesso ao microfone.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);

      this.stream = stream;
      this.ctx = ctx;
      this.analyser = analyser;
      this.buf = new Float32Array(analyser.fftSize);
      this.setState({ active: true, error: null });

      // Medição a cada 100 ms (10 fps)
      this.timer = window.setInterval(() => this.sample(), 100);
      return true;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Permissão de microfone negada. Libere o microfone no navegador.';
      this.setState({ active: false, error: msg });
      return false;
    }
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
    this.analyser = null;
    this.setState({ active: false, micLevel: 0, pitchOffset: null });
  }

  private sample(): void {
    if (!this.analyser || !this.ctx) return;
    this.analyser.getFloatTimeDomainData(this.buf);

    let sumSq = 0;
    for (let i = 0; i < this.buf.length; i++) {
      const s = this.buf[i] ?? 0;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / this.buf.length);
    const micLevel = Math.min(1, Math.sqrt(rms) * 2.2);

    const eng = engine.getState();
    if (!eng.playing || eng.countInBeat > 0) {
      this.setState({ micLevel, pitchOffset: null });
      return;
    }

    const nowSec = engine.getCurrentTime();
    const refMidi = engine.getGuideMidiAt(nowSec);
    const reading = detectPitch(this.buf, this.ctx.sampleRate, 0.018);

    if (refMidi !== null) this.guideVoicedFrames++;
    if (reading) this.sangFrames++;

    if (reading && refMidi !== null) {
      this.sangOnGuideFrames++;
      this.comparedFrames++;
      const dist = pitchClassDistance(reading.midi, refMidi);
      const offset = signedPitchOffset(reading.midi, refMidi);

      let framePts: number;
      let feedback: KaraokeState['feedback'];
      if (dist <= 0.65) {
        framePts = 100;
        this.perfectFrames++;
        feedback = 'Perfeito!';
      } else if (dist <= 1.25) {
        framePts = 84;
        feedback = 'Ótimo!';
      } else if (dist <= 2.1) {
        framePts = 58;
        feedback = 'Quase lá';
      } else {
        framePts = 25;
        feedback = 'Fora do tom';
      }

      this.scoreSum += framePts;
      this.setState({
        micLevel,
        pitchOffset: offset,
        feedback,
        liveScore: Math.round(this.scoreSum / this.comparedFrames),
        sangSeconds: this.sangFrames / 10,
        comparedFrames: this.comparedFrames,
      });
      return;
    }

    this.setState({
      micLevel,
      pitchOffset: null,
      sangSeconds: this.sangFrames / 10,
      feedback: reading ? 'Ótimo!' : 'Cante no microfone…',
    });
  }

  /** Gera o boletim final (nota 0–100, estrelas e veredito) ao terminar a música. */
  buildSummary(): KaraokeSummary {
    const sangSeconds = Math.round(this.sangFrames / 10);
    if (this.comparedFrames < 8) {
      return {
        score: 0,
        pitchScore: 0,
        presenceScore: 0,
        perfectRate: 0,
        sangSeconds,
        stars: 1,
        title: 'Pouca voz detectada',
        message:
          'Cante mais próximo do microfone durante os versos para receber sua avaliação de afinação!',
      };
    }

    const pitchScore = Math.round(this.scoreSum / this.comparedFrames);
    const presenceScore =
      this.guideVoicedFrames > 0
        ? Math.min(100, Math.round((this.sangOnGuideFrames / this.guideVoicedFrames) * 115))
        : 100;
    const perfectRate = Math.round((this.perfectFrames / this.comparedFrames) * 100);

    // 78% afinação + 22% presença vocal (impede nota máxima cantando só 2 segundos)
    const score = Math.min(100, Math.max(0, Math.round(pitchScore * 0.78 + presenceScore * 0.22)));

    let stars: KaraokeSummary['stars'];
    let title: string;
    let message: string;
    if (score >= 90) {
      stars = 5;
      title = 'Show de Estádio!';
      message = 'Afinação impecável e presença de palco profissional. Pode gravar o DVD!';
    } else if (score >= 78) {
      stars = 4;
      title = 'Mandou Muito Bem!';
      message = 'Ótima afinação na maior parte da música. O público cantou junto!';
    } else if (score >= 62) {
      stars = 3;
      title = 'No Caminho Certo!';
      message = 'Boa performance! Experimente ajustar ±1 semitom no palco para encaixar melhor na sua voz.';
    } else if (score >= 45) {
      stars = 2;
      title = 'Vale Mais um Ensaio!';
      message = 'Algumas notas escaparam do tom — ligue a Voz Guia baixinha para praticar a melodia.';
    } else {
      stars = 1;
      title = 'Aquecendo a Voz!';
      message = 'Teste mudar o tom da música ou diminuir a velocidade (0,90x) para pegar o jeito.';
    }

    return {
      score,
      pitchScore,
      presenceScore,
      perfectRate,
      sangSeconds,
      stars,
      title,
      message,
    };
  }
}

export const karaokeScorer = new KaraokeScorer();
