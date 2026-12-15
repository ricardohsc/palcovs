# PalcoVS — Player Multipista para Palco (PWA Offline)

Aplicativo web progressivo (PWA) estilo **Power Tom / Moises para Palco**, desenvolvido em **React 19, TypeScript, Vite e Tailwind CSS**, 100% **Client-Side / Local-First**. Todo o áudio, letras, cifras e setlists ficam salvos localmente no aparelho via **IndexedDB** — sem custos de servidor e funcionando 100% offline em Android, iOS e Desktop após o primeiro acesso.

## Principais Recursos

- **Motor de Áudio Multipista (Web Audio API + AudioWorklet):** reproduz de 2 a 6 stems simultâneos com sincronização exata em um único cursor de amostras.
- **Mixer Completo por Canal:** fader de volume individual (`0%` a `100%`), botões **Mute (`M`)** e **Solo (`S`)** com lógica correta, controle Master e medidor **VU** em tempo real (`AnalyserNode`).
- **Tom e Velocidade Independentes (sem `SharedArrayBuffer`):** algoritmo WSOLA em `AudioWorklet` single-thread — compatível com iOS Safari e Vercel sem conflito de headers COOP/COEP:
  - Tom de `-6` a `+6` semitons (½ em ½ tom) sem alterar a velocidade.
  - Velocidade de `0.50x` a `1.50x` (passos de `0.05x`) sem alterar o tom.
- **Letras Sincronizadas (`.lrc`) + Cifras Transponíveis (`ChordPro`):** rolagem automática suave centralizada, clique em qualquer verso para pular para aquele instante, alinhamento de acordes sobre as sílabas e transposição automática em tempo real (incluindo sustenidos, bemóis, extensões e baixos invertidos como `D/F#` e `G/B`).
- **Modo Palco (Stage Mode) + Setlists:** tela cheia de alto contraste com **Screen Wake Lock API** (indicador *Tela Ativa*), botões grandes para toque no pedestal, **Count-in de 4 tempos** (clique sonoro + indicador `1 - 2 - 3 - 4` no BPM da música) e botão rápido **Mutar Voz Guia**.
- **Música Demo Integrada:** no primeiro acesso, o app sintetiza automaticamente 4 stems WAV reais (*Bateria, Baixo, Base de Acordes e Melodia Guia*) via `OfflineAudioContext`, com letra `.lrc` e cifra ChordPro prontas para testar na hora.
- **Backup em JSON:** exporte e importe metadados, letras, cifras e setlists para não perder seu repertório ao trocar de celular.

---

## Estrutura do Projeto

```text
palcovs/
├── .github/workflows/ci.yml   # CI: npm ci, lint, Vitest e build
├── public/                    # Ícones PWA (192x192, 512x512, maskable, SVG)
├── scripts/
│   ├── separar_stems.py       # Script Python com Demucs (htdemucs_6s)
│   └── requirements.txt
├── src/
│   ├── audio/                 # Motor multipista + AudioWorklet WSOLA
│   ├── parsers/               # Parser .lrc, ChordPro, transposição e testes
│   ├── storage/               # IndexedDB (Dexie) e Backup JSON
│   ├── components/            # Biblioteca, Mixer, Teleprompter, Modo Palco, Setlists
│   └── utils/                 # Formatação, detecção iOS/WakeLock e gerador demo
├── vercel.json                # SPA rewrite + headers no-cache do Service Worker
└── vite.config.ts             # Vite + Tailwind + VitePWA (autoUpdate)
```

---

## 1. Como Rodar Localmente

Pré-requisito: **Node.js 20.19+** (recomendado Node 22).

```bash
# 1. Instale as dependências
npm install

# 2. Inicie o servidor de desenvolvimento
npm run dev
```

Abra o endereço exibido no terminal (geralmente `http://localhost:5173`).

Outros comandos úteis:

```bash
npm run lint     # Verifica regras ESLint + TypeScript
npm test         # Roda os testes unitários (Vitest)
npm run build    # Gera o build de produção em dist/
npm run preview  # Testa localmente o build de produção + PWA
```

---

## 2. Como Subir para o GitHub e Publicar Grátis na Vercel

1. **Crie um repositório no GitHub** (ex.: `palcovs`).
2. **Envie o código para a branch `main`:**
   ```bash
   git add .
   git commit -m "feat: versão inicial do PalcoVS"
   git remote add origin https://github.com/SEU_USUARIO/palcovs.git
   git push -u origin main
   ```
   A partir desse momento, o workflow em `.github/workflows/ci.yml` executará automaticamente `npm ci`, `npm run lint`, `npm test` e `npm run build` em todo push ou Pull Request.
3. **Conecte na Vercel (plano Hobby gratuito):**
   - Acesse [vercel.com](https://vercel.com), clique em **Add New → Project** e importe o repositório `palcovs`.
   - A Vercel detectará automaticamente o `vite` e as configurações do `vercel.json` (`buildCommand: npm run build`, `outputDirectory: dist`, rewrites SPA e headers `no-cache` para `sw.js` e `registerSW.js`).
   - Clique em **Deploy**. Em menos de 1 minuto seu link HTTPS estará no ar (HTTPS é obrigatório para PWA e Screen Wake Lock).

---

## 3. Como Instalar como Aplicativo (PWA)

Após abrir o link publicado na Vercel (ou `npm run preview`):

- **Android (Chrome / Edge):**
  1. Toque no menu `⋮` no canto superior direito.
  2. Selecione **Instalar aplicativo** ou **Adicionar à tela inicial**.
  3. O PalcoVS abrirá em tela cheia (`standalone`) e funcionará mesmo no modo avião.
- **iPhone / iPad (iOS Safari):**
  1. Abra o link no **Safari**.
  2. Toque no botão **Compartilhar** (quadrado com seta para cima).
  3. Role para baixo e toque em **Adicionar à Tela de Início** → **Adicionar**.
  4. Dica de palco no iOS: mantenha a chave lateral fora do modo silencioso (ou use fone/cabo P2/interface de áudio).

---

## 4. Como Usar o Script Python (Demucs) para Preparar Novas Músicas

O script em `scripts/separar_stems.py` usa o modelo **Demucs `htdemucs_6s`** para separar qualquer MP3/WAV em 6 faixas (*Voz Guia, Bateria, Baixo, Guitarra, Teclado e Outros*) diretamente no seu computador.

### Instalação (uma única vez)

Requer **Python 3.10+** e **FFmpeg** instalado no sistema (para exportar em MP3).

```bash
cd scripts
python3 -m venv .venv
source .venv/bin/activate      # No Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

### Separando uma música

```bash
# Gera MP3 192 kbps (recomendado para economizar espaço no celular)
python separar_stems.py "/caminho/para/Minha Musica.mp3"

# Ou em WAV sem perda, usando GPU NVIDIA (cuda) ou Apple Silicon (mps)
python separar_stems.py "Minha Musica.wav" --formato wav --device cuda
```

Os 6 arquivos serão salvos em `scripts/stems/Minha Musica/` com nomes padronizados (`01_voz_guia.mp3`, `02_bateria.mp3`, `03_baixo.mp3`, `04_guitarra.mp3`, `05_teclado.mp3`, `06_outros.mp3`).

Depois, no **PalcoVS**:
1. Vá em **Biblioteca → Importar Música**.
2. Selecione os 6 arquivos da pasta gerada (o papel de cada faixa será preenchido automaticamente).
3. Informe Título, Artista, Tom Original e BPM, cole ou carregue o `.lrc` e a cifra, e clique em **Salvar na Biblioteca**.
