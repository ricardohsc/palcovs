#!/usr/bin/env python3
"""
PalcoVS — Script auxiliar para separar uma música (.mp3/.wav/.flac) em 6 stems
usando o modelo Demucs `htdemucs_6s` localmente no seu computador.

Faixas geradas (prontas para importar no PalcoVS com detecção automática de papel):
  - 01_voz_guia.<ext>   (vocals)
  - 02_bateria.<ext>    (drums)
  - 03_baixo.<ext>      (bass)
  - 04_guitarra.<ext>   (guitar)
  - 05_teclado.<ext>    (piano)
  - 06_outros.<ext>     (other)

Uso:
  python separar_stems.py "caminho/da/musica.mp3"
  python separar_stems.py "musica.wav" --formato mp3 --bitrate 192 --saida ./stems
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

MODELO = "htdemucs_6s"

# Mapeia os nomes padrão do Demucs para nomes amigáveis que o importador do PalcoVS reconhece.
MAPA_FAIXAS: dict[str, str] = {
    "vocals": "01_voz_guia",
    "drums": "02_bateria",
    "bass": "03_baixo",
    "guitar": "04_guitarra",
    "piano": "05_teclado",
    "other": "06_outros",
}


def separar(
    entrada: Path,
    diretorio_saida: Path,
    formato: str,
    bitrate: int,
    dispositivo: str | None,
) -> Path:
    if not entrada.exists():
        raise FileNotFoundError(f"Arquivo de áudio não encontrado: {entrada}")

    nome_musica = entrada.stem
    pasta_destino = diretorio_saida / nome_musica
    pasta_destino.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="palcovs_demucs_") as tmp:
        cmd = [
            sys.executable,
            "-m",
            "demucs.separate",
            "-n",
            MODELO,
            "-o",
            tmp,
        ]
        if formato == "mp3":
            cmd.extend(["--mp3", "--mp3-bitrate", str(bitrate)])
        if dispositivo:
            cmd.extend(["-d", dispositivo])
        cmd.append(str(entrada))

        print(f"Executando Demucs ({MODELO}) em: {entrada.name}")
        print("Comando:", " ".join(cmd))
        resultado = subprocess.run(cmd, check=False)
        if resultado.returncode != 0:
            raise RuntimeError(
                "Falha ao executar o Demucs. Verifique se as dependências em "
                "scripts/requirements.txt e o FFmpeg (para MP3) estão instalados."
            )

        pasta_gerada = Path(tmp) / MODELO / nome_musica
        if not pasta_gerada.exists():
            raise RuntimeError(f"Pasta de saída esperada não encontrada: {pasta_gerada}")

        ext = "mp3" if formato == "mp3" else "wav"
        copiados = 0
        for origem_nome, destino_nome in MAPA_FAIXAS.items():
            arquivo_origem = pasta_gerada / f"{origem_nome}.{ext}"
            if arquivo_origem.exists():
                arquivo_destino = pasta_destino / f"{destino_nome}.{ext}"
                shutil.copy2(arquivo_origem, arquivo_destino)
                print(f"  ✓ {arquivo_destino.name}")
                copiados += 1

        if copiados == 0:
            raise RuntimeError("Nenhum stem foi copiado. Verifique a saída do Demucs.")

    return pasta_destino


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Separa uma música em 6 stems prontos para importar no PalcoVS (Demucs htdemucs_6s)."
    )
    parser.add_argument("arquivo", type=Path, help="Caminho do arquivo .mp3, .wav ou .flac")
    parser.add_argument(
        "-o",
        "--saida",
        type=Path,
        default=Path("stems"),
        help="Pasta onde a subpasta da música será criada (padrão: ./stems)",
    )
    parser.add_argument(
        "-f",
        "--formato",
        choices=["mp3", "wav"],
        default="mp3",
        help="Formato dos stems exportados (padrão: mp3, menor para celular/IndexedDB)",
    )
    parser.add_argument(
        "-b",
        "--bitrate",
        type=int,
        default=192,
        help="Bitrate em kbps quando --formato=mp3 (padrão: 192)",
    )
    parser.add_argument(
        "-d",
        "--device",
        default=None,
        help="Dispositivo PyTorch opcional: cuda, mps (Apple Silicon) ou cpu",
    )
    args = parser.parse_args()

    try:
        destino = separar(args.arquivo, args.saida, args.formato, args.bitrate, args.device)
        print(f"\nPronto! Pasta criada em: {destino.resolve()}")
        print("Agora abra o PalcoVS → Biblioteca → Importar Música e selecione os 6 arquivos dessa pasta.")
        return 0
    except Exception as exc:  # noqa: BLE001
        print(f"Erro: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
