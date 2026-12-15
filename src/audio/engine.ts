/**
 * AudioEngine — motor de áudio multipista (thread principal).
 *
 * Grafo de áudio:
 *
 *   AudioWorkletNode (1 saída estéreo por stem, todas no mesmo cursor)
 *     ├─ saída 0 → GainNode (fader/mute/solo) → AnalyserNode (VU) ─┐
 *     ├─ saída 1 → GainNode → AnalyserNode ───────────────────────┤→ GainNode master → destination
 *     └─ …                                                         │
 *   OscillatorNode (clique do count-in) → GainNode envelope ───────┘
 *
 * O estado é imutável e exposto via subscribe/getState (compatível com useSyncExternalStore).
 */
import workletUrl from './worklet/multitrack-processor.ts?worker&url';
import { PROCESSOR_NAME, type FromWorkletMessage, type ToWorkletMessage } from './protocol';
import { CONTOUR_FPS, extractVocalContour } from './pitchDetect';
import type { StemRole } from './roles';
import { clamp } from '../utils/format';

export const PITCH_MIN = -6;
export const PITCH_MAX = 6;
export const TEMPO_MIN = 0.5;
export const TEMPO_MAX = 1.5;
export const TEMPO_STEP = 0.05;
/** Acima deste total de PCM decodificado os stems são convertidos para mono (protege a memória do iOS). */
const STEREO_BUDGET_BYTES = 320 * 1024 * 1024;

export interface StemSource {
  id: string;
  role: StemRole;
  name: string;
  blob: Blob;
}

export interface ChannelState {
  id: string;
  role: StemRole;
  name: string;
  /** 0..1 (exibido como 0% a 100%). */
  volume: number;
  muted: boolean;
  solo: boolean;
}

export type EngineStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface EngineState {
  status: EngineStatus;
  songId: string | null;
  error: string | null;
  loadProgress: number;
  playing: boolean;
  duration: number;
  /** Semitons (−6..+6). */
  pitch: number;
  /** Velocidade (0.5..1.5). */
  tempo: number;
  masterVolume: number;
  channels: ChannelState[];
  /** 0 = sem contagem; 1..N = tempo atual do count-in. */
  countInBeat: number;
  countInTotal: number;
  contextState: AudioContextState | 'none';
  mono: boolean;
}

const INITIAL_STATE: EngineState = {
  status: 'idle',
  songId: null,
  error: null,
  loadProgress: 0,
  playing: false,
  duration: 0,
  pitch: 0,
  tempo: 1,
  masterVolume: 1,
  channels: [],
  countInBeat: 0,
  countInTotal: 4,
  contextState: 'none',
  mono: false,
};

type Listener = () => void;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private workletLoaded: Promise<void> | null = null;
  private node: AudioWorkletNode | null = null;
  private gains: GainNode[] = [];
  private analysers: AnalyserNode[] = [];
  private analyserBuf: Float32Array<ArrayBuffer> = new Float32Array(256);
  private master: GainNode | null = null;
  private state: EngineState = INITIAL_STATE;
  private listeners = new Set<Listener>();
  private endedListeners = new Set<Listener>();
  /** Última posição informada pelo worklet (base para extrapolar o tempo na UI). */
  private lastPos = { frame: 0, ctxTime: 0, playing: false };
  private loadToken = 0;
  private countInTimers: number[] = [];
  private countInOscillators: OscillatorNode[] = [];
  private unlocked = false;
  /** Contorno de referência da Voz Guia (nota MIDI a 10 fps) para nota de afinação no karaokê. */
  private guideContour: Float32Array | null = null;

  // ------------------------------------------------------------------ estado
  getState = (): EngineState => this.state;

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  onEnded(fn: Listener): () => void {
    this.endedListeners.add(fn);
    return () => this.endedListeners.delete(fn);
  }

  private setState(patch: Partial<EngineState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? 44100;
  }

  // ------------------------------------------------------- contexto / iOS
  /** Cria o AudioContext (suspenso até um gesto do usuário) e registra o AudioWorklet. */
  private ensureContext(): AudioContext {
    if (this.ctx) return this.ctx;
    // 'playback' = buffers maiores → menos falhas em celulares durante o show.
    const ctx = new AudioContext({ latencyHint: 'playback' });
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.state.masterVolume;
    this.master.connect(ctx.destination);

    ctx.addEventListener('statechange', () => {
      this.setState({ contextState: ctx.state });
      // iOS: ligação telefônica/Siri "interrompe" o contexto. Pausamos para a UI ficar coerente.
      const st = ctx.state as string;
      if ((st === 'interrupted' || st === 'suspended') && this.state.playing && this.unlocked) {
        this.pause();
      }
    });
    this.setState({ contextState: ctx.state });

    // Ao voltar para a aba/app, tenta retomar o contexto que o SO suspendeu.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.unlocked && ctx.state !== 'running') {
        void ctx.resume().catch(() => undefined);
      }
    });
    window.addEventListener('pageshow', () => {
      if (this.unlocked && ctx.state !== 'running') void ctx.resume().catch(() => undefined);
    });
    return ctx;
  }

  private loadWorklet(ctx: AudioContext): Promise<void> {
    if (!this.workletLoaded) {
      this.workletLoaded = ctx.audioWorklet.addModule(workletUrl).catch((err: unknown) => {
        this.workletLoaded = null;
        throw err;
      });
    }
    return this.workletLoaded;
  }

  /**
   * Desbloqueia o áudio. DEVE ser chamado dentro de um gesto do usuário (toque/clique):
   * iOS Safari só permite iniciar o AudioContext nesse momento.
   */
  async unlock(): Promise<void> {
    const ctx = this.ensureContext();
    // iOS 16.4+: tipo "playback" faz o áudio tocar mesmo com a chave de silencioso ligada.
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession) {
      try {
        nav.audioSession.type = 'playback';
      } catch {
        /* não suportado */
      }
    }
    if (ctx.state !== 'running') {
      try {
        await ctx.resume();
      } catch {
        return;
      }
    }
    if (!this.unlocked) {
      // Toca 1 amostra de silêncio: necessário em versões antigas do iOS para "liberar" o hardware.
      const buf = ctx.createBuffer(1, 1, ctx.sampleRate);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
      this.unlocked = true;
    }
    this.setState({ contextState: ctx.state });
  }

  // ---------------------------------------------------------------- carga
  /** Decodifica e carrega os stems de uma música no worklet. */
  async load(
    songId: string,
    sources: StemSource[],
    opts: { pitch?: number; tempo?: number; voiceMuted?: boolean } = {},
  ): Promise<void> {
    const token = ++this.loadToken;
    this.cancelCountIn();
    if (this.node) this.post({ type: 'pause' });
    this.setState({
      status: 'loading',
      songId,
      error: null,
      loadProgress: 0,
      playing: false,
      duration: 0,
      channels: [],
      pitch: clamp(Math.round(opts.pitch ?? 0), PITCH_MIN, PITCH_MAX),
      tempo: clamp(opts.tempo ?? 1, TEMPO_MIN, TEMPO_MAX),
    });

    try {
      if (sources.length === 0) throw new Error('Esta música não tem faixas de áudio.');
      const ctx = this.ensureContext();
      await this.loadWorklet(ctx);

      // 1) Decodifica cada arquivo (MP3/WAV/OGG) na taxa de amostragem do contexto.
      const decoded: AudioBuffer[] = [];
      for (let i = 0; i < sources.length; i++) {
        const src = sources[i] as StemSource;
        const data = await src.blob.arrayBuffer();
        const audio = await ctx.decodeAudioData(data);
        if (token !== this.loadToken) return; // outra música foi pedida no meio da carga
        decoded.push(audio);
        this.setState({ loadProgress: (i + 1) / (sources.length + 1) });
      }

      // 2) Todos os stems recebem o mesmo comprimento (o maior) → sincronia por índice de amostra.
      const length = Math.max(...decoded.map((b) => b.length));
      const totalStereoBytes = decoded.length * length * 2 * 4;
      const mono = totalStereoBytes > STEREO_BUDGET_BYTES;

      const stems: Float32Array[][] = [];
      const mix = new Float32Array(length);
      for (const buf of decoded) {
        const channels: Float32Array[] = [];
        const nCh = mono ? 1 : Math.min(2, buf.numberOfChannels);
        for (let c = 0; c < nCh; c++) {
          const out = new Float32Array(length); // cópia própria → pode ser transferida sem copiar de novo
          if (mono && buf.numberOfChannels > 1) {
            // Downmix L+R para mono.
            const l = buf.getChannelData(0);
            const r = buf.getChannelData(1);
            for (let k = 0; k < buf.length; k++) out[k] = 0.5 * ((l[k] ?? 0) + (r[k] ?? 0));
          } else {
            out.set(buf.getChannelData(c));
          }
          channels.push(out);
        }
        // 3) Mixdown mono (só para a busca de similaridade do WSOLA).
        const first = channels[0] as Float32Array;
        for (let k = 0; k < length; k++) mix[k] = (mix[k] ?? 0) + (first[k] ?? 0);
        stems.push(channels);
      }
      if (token !== this.loadToken) return;

      // 4) Recria o nó do worklet com uma saída estéreo por stem.
      this.disposeNode();
      const node = new AudioWorkletNode(ctx, PROCESSOR_NAME, {
        numberOfInputs: 0,
        numberOfOutputs: stems.length,
        outputChannelCount: stems.map(() => 2),
      });
      node.port.onmessage = (e: MessageEvent<FromWorkletMessage>) => this.onWorkletMessage(e.data);
      this.node = node;

      const master = this.master as GainNode;
      this.gains = stems.map((_, i) => {
        const g = ctx.createGain();
        const a = ctx.createAnalyser();
        a.fftSize = 256;
        a.smoothingTimeConstant = 0.6;
        node.connect(g, i); // saída i do worklet → fader do canal i
        g.connect(a);
        a.connect(master);
        this.analysers[i] = a;
        return g;
      });
      this.analysers.length = stems.length;

      // Extrai o contorno melódico da Voz Guia antes de transferir os buffers (mesmo se estiver mutada!)
      const voiceIdx = sources.findIndex((s) => s.role === 'voz');
      this.guideContour =
        voiceIdx >= 0 && stems[voiceIdx]?.[0]
          ? extractVocalContour(stems[voiceIdx]![0]!, ctx.sampleRate)
          : null;

      // 5) Transfere os buffers (zero cópia) para a thread de áudio.
      const transfer: ArrayBuffer[] = [mix.buffer];
      for (const chs of stems) for (const ch of chs) transfer.push(ch.buffer as ArrayBuffer);
      this.post({ type: 'load', stems, mix, length }, transfer);
      this.post({ type: 'params', pitchSemitones: this.state.pitch, tempo: this.state.tempo });

      this.lastPos = { frame: 0, ctxTime: ctx.currentTime, playing: false };
      const channels: ChannelState[] = sources.map((s) => ({
        id: s.id,
        role: s.role,
        name: s.name,
        volume: 0.85,
        muted: Boolean(opts.voiceMuted && s.role === 'voz'),
        solo: false,
      }));
      this.setState({ status: 'ready', duration: length / ctx.sampleRate, channels, loadProgress: 1, mono });
      this.applyGains(true);
    } catch (err) {
      if (token !== this.loadToken) return;
      console.error(err);
      this.setState({
        status: 'error',
        error: err instanceof Error ? err.message : 'Falha ao carregar o áudio.',
      });
    }
  }

  private disposeNode(): void {
    if (this.node) {
      this.post({ type: 'dispose' });
      this.node.port.onmessage = null;
      this.node.disconnect();
    }
    for (const g of this.gains) g.disconnect();
    for (const a of this.analysers) a.disconnect();
    this.node = null;
    this.gains = [];
    this.analysers = [];
  }

  private post(msg: ToWorkletMessage, transfer: Transferable[] = []): void {
    this.node?.port.postMessage(msg, transfer);
  }

  private onWorkletMessage(msg: FromWorkletMessage): void {
    switch (msg.type) {
      case 'pos':
        this.lastPos = { frame: msg.frame, ctxTime: msg.ctxTime, playing: msg.playing };
        break;
      case 'ended':
        this.lastPos = { frame: this.state.duration * this.sampleRate, ctxTime: this.ctx?.currentTime ?? 0, playing: false };
        this.setState({ playing: false });
        for (const fn of this.endedListeners) fn();
        break;
      case 'loaded':
        break;
    }
  }

  // ------------------------------------------------------------ transporte
  /** Tempo atual da música em segundos (extrapolado entre as mensagens do worklet). */
  getCurrentTime(): number {
    const sr = this.sampleRate;
    let t = this.lastPos.frame / sr;
    if (this.lastPos.playing && this.ctx) {
      // Limita a extrapolação para não "fugir" se as mensagens atrasarem.
      const dt = Math.min(0.25, Math.max(0, this.ctx.currentTime - this.lastPos.ctxTime));
      t += dt * this.state.tempo;
    }
    return clamp(t, 0, this.state.duration);
  }

  async play(): Promise<void> {
    if (this.state.status !== 'ready' || !this.ctx) return;
    await this.unlock();
    this.cancelCountIn();
    if (this.getCurrentTime() >= this.state.duration - 0.05) this.seek(0);
    this.post({ type: 'play', when: this.ctx.currentTime });
    this.setState({ playing: true });
  }

  /**
   * Toca N cliques (oscilador Web Audio) no BPM da música — ajustado pela velocidade — e agenda o
   * início dos stems exatamente no tempo seguinte ao último clique.
   */
  async playWithCountIn(bpm: number, beats = 4): Promise<void> {
    if (this.state.status !== 'ready' || !this.ctx) return;
    await this.unlock();
    this.cancelCountIn();
    const ctx = this.ctx;
    if (this.getCurrentTime() >= this.state.duration - 0.05) this.seek(0);

    const effectiveBpm = clamp(bpm || 100, 30, 300) * this.state.tempo;
    const spb = 60 / effectiveBpm; // segundos por tempo
    const t0 = ctx.currentTime + 0.12; // pequena folga para agendar com segurança

    for (let b = 0; b < beats; b++) {
      const when = t0 + b * spb;
      // Clique: tempo 1 mais agudo (acento), demais mais graves.
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = b === 0 ? 1760 : 1175;
      env.gain.setValueAtTime(0.0001, when);
      env.gain.exponentialRampToValueAtTime(0.5, when + 0.002);
      env.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
      osc.connect(env);
      env.connect(this.master as GainNode);
      osc.start(when);
      osc.stop(when + 0.08);
      this.countInOscillators.push(osc);

      // Indicador visual sincronizado com o clique (compensando a latência de saída).
      const latency = (ctx.outputLatency || ctx.baseLatency || 0) as number;
      const delayMs = Math.max(0, (when + latency - ctx.currentTime) * 1000);
      this.countInTimers.push(window.setTimeout(() => this.setState({ countInBeat: b + 1 }), delayMs));
    }
    const startAt = t0 + beats * spb;
    this.countInTimers.push(
      window.setTimeout(() => this.setState({ countInBeat: 0 }), Math.max(0, (startAt - ctx.currentTime) * 1000)),
    );
    // O worklet espera até `startAt` (precisão de 128 amostras ≈ 3 ms).
    this.post({ type: 'play', when: startAt });
    this.setState({ playing: true, countInTotal: beats });
  }

  private cancelCountIn(): void {
    for (const t of this.countInTimers) clearTimeout(t);
    for (const o of this.countInOscillators) {
      try {
        o.stop();
      } catch {
        /* já parado */
      }
    }
    this.countInTimers = [];
    this.countInOscillators = [];
    if (this.state.countInBeat !== 0) this.setState({ countInBeat: 0 });
  }

  pause(): void {
    this.cancelCountIn();
    this.post({ type: 'pause' });
    this.setState({ playing: false });
  }

  async toggle(countIn?: { bpm: number; beats?: number }): Promise<void> {
    if (this.state.playing) this.pause();
    else if (countIn) await this.playWithCountIn(countIn.bpm, countIn.beats);
    else await this.play();
  }

  /** Pula para `seconds`. Todos os stems são reposicionados na mesma amostra. */
  seek(seconds: number): void {
    const t = clamp(seconds, 0, Math.max(0, this.state.duration - 0.01));
    const frame = Math.round(t * this.sampleRate);
    this.post({ type: 'seek', frame });
    // Atualiza imediatamente a posição local para a UI não "voltar" até a próxima mensagem.
    this.lastPos = { frame, ctxTime: this.ctx?.currentTime ?? 0, playing: this.lastPos.playing };
  }

  /** Rebaseia a extrapolação antes de mudar a velocidade (evita salto na barra de progresso). */
  private rebase(): void {
    this.lastPos = {
      frame: this.getCurrentTime() * this.sampleRate,
      ctxTime: this.ctx?.currentTime ?? 0,
      playing: this.lastPos.playing,
    };
  }

  setPitch(semitones: number): void {
    const pitch = clamp(Math.round(semitones), PITCH_MIN, PITCH_MAX);
    this.setState({ pitch });
    this.post({ type: 'params', pitchSemitones: pitch, tempo: this.state.tempo });
  }

  setTempo(tempo: number): void {
    // Arredonda para múltiplos de 0.05.
    const t = clamp(Math.round(tempo / TEMPO_STEP) * TEMPO_STEP, TEMPO_MIN, TEMPO_MAX);
    this.rebase();
    this.setState({ tempo: Number(t.toFixed(2)) });
    this.post({ type: 'params', pitchSemitones: this.state.pitch, tempo: this.state.tempo });
  }

  // ------------------------------------------------------------------ mixer
  /**
   * Regra de mute/solo:
   *  - Se ALGUM canal está em solo, só os canais em solo (e não mutados) tocam.
   *  - Caso contrário, tocam todos os não mutados.
   * O fader usa curva quadrática (mais natural ao ouvido que a linear).
   */
  private applyGains(immediate = false): void {
    if (!this.ctx) return;
    const anySolo = this.state.channels.some((c) => c.solo);
    this.state.channels.forEach((ch, i) => {
      const g = this.gains[i];
      if (!g) return;
      const audible = !ch.muted && (!anySolo || ch.solo);
      const value = audible ? ch.volume * ch.volume : 0;
      if (immediate) g.gain.value = value;
      // setTargetAtTime suaviza a mudança (~15 ms) e evita estalos.
      else g.gain.setTargetAtTime(value, this.ctx!.currentTime, 0.015);
    });
  }

  private updateChannel(index: number, patch: Partial<ChannelState>): void {
    const channels = this.state.channels.map((c, i) => (i === index ? { ...c, ...patch } : c));
    this.setState({ channels });
    this.applyGains();
  }

  setVolume(index: number, volume: number): void {
    this.updateChannel(index, { volume: clamp(volume, 0, 1) });
  }

  toggleMute(index: number): void {
    const ch = this.state.channels[index];
    if (ch) this.updateChannel(index, { muted: !ch.muted });
  }

  toggleSolo(index: number): void {
    const ch = this.state.channels[index];
    if (ch) this.updateChannel(index, { solo: !ch.solo });
  }

  /** Muta/desmuta todos os canais de um papel (ex.: "Mutar Voz Guia" no Modo Palco). */
  setRoleMuted(role: StemRole, muted: boolean): void {
    const channels = this.state.channels.map((c) => (c.role === role ? { ...c, muted } : c));
    this.setState({ channels });
    this.applyGains();
  }

  setMasterVolume(v: number): void {
    const masterVolume = clamp(v, 0, 1);
    this.setState({ masterVolume });
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(masterVolume, this.ctx.currentTime, 0.015);
  }

  /** Nível RMS (0..1) do canal, lido do AnalyserNode — usado pelo VU meter. */
  getLevel(index: number): number {
    const a = this.analysers[index];
    if (!a) return 0;
    if (this.analyserBuf.length !== a.fftSize) this.analyserBuf = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(this.analyserBuf);
    let sum = 0;
    for (let i = 0; i < this.analyserBuf.length; i++) {
      const v = this.analyserBuf[i] ?? 0;
      sum += v * v;
    }
    return Math.sqrt(sum / this.analyserBuf.length);
  }

  /**
   * Nota MIDI esperada da Voz Guia no instante `seconds`, já ajustada pela transposição atual (`pitch`).
   * Retorna null se não houver faixa de voz ou se for um trecho instrumental/silêncio.
   */
  getGuideMidiAt(seconds: number): number | null {
    if (!this.guideContour || seconds < 0) return null;
    const idx = Math.floor(seconds * CONTOUR_FPS);
    const base = this.guideContour[idx];
    if (base === undefined || Number.isNaN(base)) return null;
    return base + this.state.pitch;
  }

  /** Descarrega a música atual. */
  unload(): void {
    this.loadToken++;
    this.cancelCountIn();
    this.disposeNode();
    this.guideContour = null;
    this.setState({ ...INITIAL_STATE, contextState: this.ctx?.state ?? 'none', masterVolume: this.state.masterVolume });
  }
}

/** Instância única do motor (um único AudioContext por app). */
export const engine = new AudioEngine();

/**
 * Registra o desbloqueio do áudio no PRIMEIRO toque/clique/tecla em qualquer lugar da página.
 * Necessário para iOS Safari e recomendado no Chrome Android.
 */
export function installAudioUnlock(): void {
  const events = ['pointerdown', 'touchend', 'keydown'] as const;
  const handler = () => {
    void engine.unlock();
    for (const ev of events) window.removeEventListener(ev, handler, true);
  };
  for (const ev of events) window.addEventListener(ev, handler, { capture: true, passive: true });
}
