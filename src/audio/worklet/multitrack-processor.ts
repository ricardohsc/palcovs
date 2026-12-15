/**
 * PalcoVS — AudioWorkletProcessor multipista com mudança de tom e velocidade independentes.
 *
 * POR QUE UM ÚNICO PROCESSADOR PARA TODOS OS STEMS?
 *   Todos os stems são lidos pelo MESMO cursor de reprodução e cortados nos MESMOS grãos.
 *   Assim é matematicamente impossível um stem "escorregar" em relação aos outros: play, pause,
 *   seek e mudanças de tom/velocidade afetam todas as faixas na mesma amostra.
 *
 * ALGORITMO (WSOLA — Waveform Similarity Overlap-Add, single-thread, sem SharedArrayBuffer):
 *   - A saída é montada com grãos de G amostras sobrepostos em 50% (salto H = G/2) e janela Hann
 *     periódica (a soma de duas janelas Hann deslocadas de G/2 é exatamente 1 → reconstrução perfeita).
 *   - VELOCIDADE: a cada grão o cursor da fonte avança H * tempo amostras, enquanto a saída avança H.
 *     tempo = 0.5 → a fonte anda metade → música 2x mais longa, sem mudar a altura.
 *   - TOM: dentro de cada grão a fonte é lida a uma taxa r = 2^(semitons/12) com interpolação linear.
 *     r > 1 → frequências sobem; como o avanço entre grãos não depende de r, a duração não muda.
 *   - SIMILARIDADE: para evitar cancelamentos de fase ("som metálico"), cada novo grão é deslocado
 *     em até ±12 ms para o ponto que mais se parece com a continuação natural do grão anterior.
 *     A busca é feita no mixdown mono e o MESMO deslocamento é aplicado a todos os stems (sincronia).
 *   - Com tom 0 e velocidade 1.0 a busca é desativada e a saída é bit-a-bit a fonte original.
 */
import { PROCESSOR_NAME, type FromWorkletMessage, type ToWorkletMessage } from '../protocol';

/** Tamanho fixo do bloco de processamento do Web Audio. */
const QUANTUM = 128;
/** Quanto o ganho de fade pode mudar por bloco (4 blocos ≈ 10 ms de rampa → sem estalos). */
const FADE_STEP = 0.25;
/** Envia a posição para a UI a cada N blocos (~6 blocos ≈ 16 ms ≈ 60 fps). */
const REPORT_EVERY = 6;

class MultitrackProcessor extends AudioWorkletProcessor {
  // ---------- Fonte ----------
  /** stems[stem][canal] — PCM de cada faixa. */
  private stems: Float32Array[][] = [];
  /** Mixdown mono usado só para a busca de similaridade. */
  private mix: Float32Array = new Float32Array(0);
  /** Duração em frames. */
  private length = 0;

  // ---------- Parâmetros do WSOLA ----------
  private readonly G: number; // tamanho do grão (par)
  private readonly H: number; // salto entre grãos = G/2
  private readonly window: Float32Array; // janela Hann periódica
  private readonly searchRadius: number; // raio da busca de similaridade (amostras)
  private readonly corrPoints: number; // pontos usados na correlação

  // ---------- Buffers de síntese ----------
  /** Acumulador overlap-add por stem/canal (tamanho G). */
  private accum: Float32Array[][] = [];
  /** FIFO circular de amostras prontas por stem/canal. Leitura/escrita compartilhadas (lockstep). */
  private fifo: Float32Array[][] = [];
  /** Posição da fonte correspondente a cada amostra da FIFO (para informar o tempo exato à UI). */
  private fifoPos: Float64Array;
  private readonly fifoSize: number;
  private fifoRead = 0;
  private fifoWrite = 0;
  private fifoCount = 0;

  // ---------- Estado de reprodução ----------
  /** Posição ideal (sem deslocamento WSOLA) do início do próximo grão, em frames da fonte. */
  private analysisPos = 0;
  /** Início real (com deslocamento) do grão anterior. */
  private prevGrainStart = 0;
  private pitchRatio = 1;
  private tempo = 1;
  private exhausted = false;

  private playing = false;
  /** Instante (AudioContext.currentTime) a partir do qual o play passa a soar (count-in). */
  private startAt = 0;
  private gain = 0;
  private desiredGain = 0;
  private pendingSeek: number | null = null;
  private heardFrame = 0;
  private blockCounter = 0;
  private needsReport = true;

  constructor() {
    super();
    // Grão de ~50 ms: bom equilíbrio entre graves (precisam de janelas longas) e ataques de bateria.
    this.H = Math.round(0.025 * sampleRate);
    this.G = this.H * 2;
    this.window = new Float32Array(this.G);
    for (let k = 0; k < this.G; k++) this.window[k] = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / this.G);
    this.searchRadius = Math.round(0.012 * sampleRate);
    this.corrPoints = Math.round((0.01 * sampleRate) / 2);
    this.fifoSize = this.G * 4;
    this.fifoPos = new Float64Array(this.fifoSize);
    this.port.onmessage = (e: MessageEvent<ToWorkletMessage>) => this.onMessage(e.data);
  }

  private post(msg: FromWorkletMessage): void {
    this.port.postMessage(msg);
  }

  private onMessage(msg: ToWorkletMessage): void {
    switch (msg.type) {
      case 'load': {
        this.stems = msg.stems;
        this.mix = msg.mix;
        this.length = msg.length;
        // Cria acumuladores e FIFOs com o número de canais de cada stem.
        this.accum = this.stems.map((chs) => chs.map(() => new Float32Array(this.G)));
        this.fifo = this.stems.map((chs) => chs.map(() => new Float32Array(this.fifoSize)));
        this.playing = false;
        this.gain = 0;
        this.desiredGain = 0;
        this.resetTo(0);
        this.post({ type: 'loaded', length: this.length });
        break;
      }
      case 'play':
        if (!this.length) return;
        if (this.exhausted && this.fifoCount === 0) this.resetTo(0);
        this.startAt = msg.when;
        this.playing = true;
        this.desiredGain = 1;
        this.needsReport = true;
        break;
      case 'pause':
        // Não para imediatamente: faz fade-out e só então marca playing = false.
        this.desiredGain = 0;
        if (this.gain === 0) this.playing = false;
        this.needsReport = true;
        break;
      case 'seek':
        if (!this.playing || this.gain === 0) {
          this.resetTo(msg.frame);
        } else {
          // Tocando: faz fade-out, reposiciona e faz fade-in (evita estalo).
          this.pendingSeek = msg.frame;
        }
        break;
      case 'params':
        // Novos valores valem a partir do próximo grão — todos os stems mudam juntos.
        this.pitchRatio = Math.pow(2, msg.pitchSemitones / 12);
        this.tempo = msg.tempo;
        break;
      case 'dispose':
        this.stems = [];
        this.mix = new Float32Array(0);
        this.accum = [];
        this.fifo = [];
        this.length = 0;
        this.playing = false;
        break;
    }
  }

  /** Reposiciona o cursor e limpa todos os buffers de síntese. */
  private resetTo(frame: number): void {
    const f = Math.max(0, Math.min(frame, Math.max(0, this.length - 1)));
    this.analysisPos = f;
    // "Grão anterior virtual" para que a continuação natural seja exatamente f.
    this.prevGrainStart = f - this.H * this.pitchRatio;
    for (const chs of this.accum) for (const a of chs) a.fill(0);
    // Pré-carrega a 2ª metade desse grão virtual no acumulador: assim o primeiro grão real
    // já soma com ele e a saída começa com amplitude total (sem "fade" de 25 ms após o seek).
    this.addGrainToAccum(this.prevGrainStart);
    for (const chs of this.accum) {
      for (const a of chs) {
        a.copyWithin(0, this.H);
        a.fill(0, this.G - this.H);
      }
    }
    this.fifoRead = 0;
    this.fifoWrite = 0;
    this.fifoCount = 0;
    this.exhausted = false;
    this.heardFrame = f;
    this.needsReport = true;
  }

  /**
   * Procura, em torno da posição ideal, o início de grão mais parecido com a continuação natural
   * do grão anterior (correlação cruzada normalizada sobre o mixdown mono).
   */
  private findBestStart(ideal: number, natural: number): number {
    const mix = this.mix;
    const len = this.length;
    const base = Math.round(ideal);
    const nat = Math.round(natural);
    const stride = 2 * this.pitchRatio; // compara no mesmo "passo" em que o grão será lido
    const span = Math.ceil(this.corrPoints * stride) + 1;
    if (nat < 0 || nat + span >= len) return base;

    let best = base;
    let bestScore = -Infinity;
    for (let d = -this.searchRadius; d <= this.searchRadius; d += 2) {
      const c = base + d;
      if (c < 0 || c + span >= len) continue;
      let dot = 0;
      let energy = 1e-12;
      for (let j = 0; j < this.corrPoints; j++) {
        const off = (j * stride) | 0;
        const a = mix[c + off];
        dot += a * mix[nat + off];
        energy += a * a;
      }
      // Normaliza pela energia do candidato para não favorecer trechos apenas mais altos.
      const score = dot / Math.sqrt(energy);
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  /**
   * Lê G amostras de cada stem/canal a partir de `start`, com passo r (reamostragem por
   * interpolação linear = mudança de tom), multiplica pela janela Hann e soma no acumulador.
   */
  private addGrainToAccum(start: number): void {
    const { G, window: w } = this;
    const r = this.pitchRatio;
    for (let s = 0; s < this.stems.length; s++) {
      const chans = this.stems[s];
      const accs = this.accum[s];
      for (let c = 0; c < chans.length; c++) {
        const x = chans[c];
        const acc = accs[c];
        const n = x.length;
        let p = start;
        for (let k = 0; k < G; k++, p += r) {
          const i = Math.floor(p);
          let v = 0;
          if (i >= 0 && i < n - 1) {
            const frac = p - i;
            v = x[i] + (x[i + 1] - x[i]) * frac; // interpolação linear entre amostras vizinhas
          } else if (i === n - 1) {
            v = x[i];
          } // fora da música (antes do início/depois do fim) = silêncio
          acc[k] += v * w[k];
        }
      }
    }
  }

  /** Sintetiza um grão (para todos os stems) e move H amostras prontas para a FIFO. */
  private renderGrain(): void {
    const { G, H } = this;
    const r = this.pitchRatio;
    const t = this.tempo;
    const natural = this.prevGrainStart + H * r;

    // 1) Escolhe onde o grão começa na fonte.
    let start: number;
    if (Math.abs(r - 1) < 1e-6 && Math.abs(t - 1) < 1e-6) {
      // Sem processamento: continuação exata → reconstrução perfeita do original.
      start = natural;
      this.analysisPos = natural;
    } else {
      start = this.findBestStart(this.analysisPos, natural);
    }

    // 2) Lê o grão de cada stem/canal e soma com janela no acumulador.
    this.addGrainToAccum(start);

    // 3) As primeiras H amostras do acumulador estão completas: copia para a FIFO e desloca.
    const size = this.fifoSize;
    for (let s = 0; s < this.stems.length; s++) {
      const accs = this.accum[s];
      const fifos = this.fifo[s];
      for (let c = 0; c < accs.length; c++) {
        const acc = accs[c];
        const f = fifos[c];
        for (let k = 0; k < H; k++) f[(this.fifoWrite + k) % size] = acc[k];
        acc.copyWithin(0, H); // desliza a janela de síntese
        acc.fill(0, G - H);
      }
    }
    // Cada amostra pronta corresponde à posição ideal deste grão + k * tempo.
    for (let k = 0; k < H; k++) this.fifoPos[(this.fifoWrite + k) % size] = this.analysisPos + k * t;
    this.fifoWrite = (this.fifoWrite + H) % size;
    this.fifoCount += H;

    // 4) Avança os cursores.
    this.prevGrainStart = start;
    this.analysisPos += H * t;
    if (this.analysisPos >= this.length) this.exhausted = true;
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    this.blockCounter++;

    // Sem música carregada ou parado (e já silenciado): saídas ficam zeradas.
    if (!this.length || !this.playing) {
      this.maybeReport();
      return true;
    }
    // Count-in: aguardando o instante agendado.
    if (currentTime < this.startAt) {
      this.maybeReport();
      return true;
    }

    // Seek com fade: quando o fade-out termina, reposiciona.
    if (this.pendingSeek !== null && this.gain === 0) {
      this.resetTo(this.pendingSeek);
      this.pendingSeek = null;
    }
    const target = this.pendingSeek !== null ? 0 : this.desiredGain;

    // Garante 128 amostras prontas na FIFO.
    while (this.fifoCount < QUANTUM && !this.exhausted) this.renderGrain();
    const n = Math.min(QUANTUM, this.fifoCount);

    // Rampa linear de ganho dentro do bloco (fade-in/out sem estalos).
    const g0 = this.gain;
    const g1 = target > g0 ? Math.min(target, g0 + FADE_STEP) : Math.max(target, g0 - FADE_STEP);
    const size = this.fifoSize;

    for (let s = 0; s < this.stems.length && s < outputs.length; s++) {
      const out = outputs[s];
      const fifos = this.fifo[s];
      for (let ch = 0; ch < out.length; ch++) {
        const o = out[ch];
        // Stem mono → copia o mesmo canal para L e R.
        const f = fifos[Math.min(ch, fifos.length - 1)];
        for (let i = 0; i < n; i++) {
          const g = g0 + ((g1 - g0) * (i + 1)) / QUANTUM;
          o[i] = f[(this.fifoRead + i) % size] * g;
        }
      }
    }

    if (n > 0) this.heardFrame = this.fifoPos[(this.fifoRead + n - 1) % size];
    this.fifoRead = (this.fifoRead + n) % size;
    this.fifoCount -= n;
    this.gain = g1;

    // Fade-out de pause concluído.
    if (this.desiredGain === 0 && this.gain === 0 && this.pendingSeek === null) {
      this.playing = false;
      this.needsReport = true;
    }
    // Fim da música.
    if (this.exhausted && this.fifoCount === 0) {
      this.playing = false;
      this.gain = 0;
      this.desiredGain = 0;
      this.heardFrame = this.length;
      this.post({ type: 'ended' });
      this.needsReport = true;
    }

    this.maybeReport();
    return true;
  }

  private maybeReport(): void {
    if (this.needsReport || (this.playing && this.blockCounter % REPORT_EVERY === 0)) {
      this.needsReport = false;
      this.post({
        type: 'pos',
        frame: Math.min(this.heardFrame, this.length),
        ctxTime: currentTime,
        playing: this.playing && currentTime >= this.startAt,
      });
    }
  }
}

registerProcessor(PROCESSOR_NAME, MultitrackProcessor);
