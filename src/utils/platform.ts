/**
 * Utilitários de plataforma: detecção de iOS, suporte a Wake Lock e desbloqueio do áudio.
 */

/** iPhone/iPad (inclui iPadOS que se apresenta como Mac com touch). */
export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

/** App aberto como PWA instalado (tela inicial). */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return window.matchMedia?.('(display-mode: standalone)').matches || nav.standalone === true;
}

export function supportsWakeLock(): boolean {
  return typeof navigator !== 'undefined' && 'wakeLock' in navigator;
}

export function supportsAudioWorklet(): boolean {
  return typeof window !== 'undefined' && typeof AudioWorkletNode !== 'undefined';
}

export function supportsFullscreen(): boolean {
  return typeof document !== 'undefined' && Boolean(document.documentElement.requestFullscreen);
}

/**
 * Wrapper da Screen Wake Lock API que readquire a trava automaticamente quando a aba volta
 * a ficar visível (o navegador libera a trava sempre que a página é ocultada).
 */
export class WakeLockManager {
  private sentinel: WakeLockSentinel | null = null;
  private wanted = false;
  private listeners = new Set<(active: boolean) => void>();

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (this.wanted && document.visibilityState === 'visible') void this.acquire();
      });
    }
  }

  get active(): boolean {
    return this.sentinel !== null && !this.sentinel.released;
  }

  onChange(fn: (active: boolean) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this.active);
  }

  async request(): Promise<boolean> {
    this.wanted = true;
    return this.acquire();
  }

  private async acquire(): Promise<boolean> {
    if (!supportsWakeLock() || this.active) {
      this.emit();
      return this.active;
    }
    try {
      this.sentinel = await navigator.wakeLock.request('screen');
      this.sentinel.addEventListener('release', () => this.emit());
    } catch {
      this.sentinel = null; // ex.: bateria fraca ou aba não visível
    }
    this.emit();
    return this.active;
  }

  async release(): Promise<void> {
    this.wanted = false;
    try {
      await this.sentinel?.release();
    } catch {
      /* já liberado */
    }
    this.sentinel = null;
    this.emit();
  }
}

export const wakeLock = new WakeLockManager();
