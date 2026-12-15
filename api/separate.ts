/**
 * Vercel Serverless Function: /api/separate
 *
 * Integração com a Replicate API rodando Demucs (`htdemucs_6s`) em GPU para separar
 * 1 arquivo MP3/WAV em 6 stems reais com qualidade de estúdio:
 *   vocals, drums, bass, guitar, piano, other.
 *
 * Endpoints:
 *   GET  /api/separate?action=status            -> informa se REPLICATE_API_TOKEN está configurado
 *   POST /api/separate?action=start             -> envia o áudio binário para a Replicate e inicia o job
 *   GET  /api/separate?action=poll&id=<predId>  -> consulta status e URLs dos 6 stems
 *   GET  /api/separate?action=download&url=...  -> faz proxy seguro dos MP3s gerados em replicate.delivery
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

const REPLICATE_API = 'https://api.replicate.com/v1';
const DEMUCS_VERSION = '25a173108cff36ef9f80f854c162d01df9e6528be175794b81158fa03836d953';

// Desabilita o bodyParser padrão da Vercel para receber o áudio binário puro (sem inflar 33% em base64).
export const config = {
  api: {
    bodyParser: false,
  },
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readRawBody(req: IncomingMessage, maxBytes = 4_400_000): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('Arquivo maior que o limite de 4,2 MB da função serverless da Vercel.');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function isAllowedStemUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return (
      u.protocol === 'https:' &&
      (u.hostname === 'replicate.delivery' || u.hostname.endsWith('.replicate.delivery'))
    );
  } catch {
    return false;
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const token = process.env.REPLICATE_API_TOKEN?.trim();
  const reqUrl = new URL(req.url ?? '/', 'http://localhost');
  const action = reqUrl.searchParams.get('action') ?? 'status';

  // 1) Status: informa à UI se a IA na nuvem está pronta
  if (req.method === 'GET' && action === 'status') {
    sendJson(res, 200, { configured: Boolean(token), model: 'htdemucs_6s' });
    return;
  }

  if (!token) {
    sendJson(res, 503, {
      error: 'REPLICATE_API_TOKEN não configurado nas variáveis de ambiente da Vercel.',
    });
    return;
  }

  try {
    // 2) Start: recebe áudio binário -> sobe no Replicate Files API -> dispara Demucs htdemucs_6s
    if (req.method === 'POST' && action === 'start') {
      const audioBuffer = await readRawBody(req);
      if (audioBuffer.length === 0) {
        sendJson(res, 400, { error: 'Nenhum dado de áudio recebido.' });
        return;
      }

      const rawName = String(req.headers['x-filename'] ?? 'musica.mp3');
      const safeName = decodeURIComponent(rawName).replace(/[^a-zA-Z0-9._-]/g, '_') || 'musica.mp3';
      const contentType = String(req.headers['content-type'] ?? 'audio/mpeg');

      // Upload para Replicate Files API
      const form = new FormData();
      form.append('content', new Blob([new Uint8Array(audioBuffer)], { type: contentType }), safeName);

      const uploadRes = await fetch(`${REPLICATE_API}/files`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      if (!uploadRes.ok) {
        const detail = await uploadRes.text();
        sendJson(res, uploadRes.status, {
          error: `Falha ao enviar áudio para a Replicate (${uploadRes.status}): ${detail.slice(0, 200)}`,
        });
        return;
      }

      const uploaded = (await uploadRes.json()) as { urls?: { get?: string } };
      const audioUrl = uploaded.urls?.get;
      if (!audioUrl) {
        sendJson(res, 502, { error: 'Replicate não retornou URL do arquivo enviado.' });
        return;
      }

      // Cria a predição assíncrona (retorna em <1s; a UI faz polling até concluir)
      const predRes = await fetch(`${REPLICATE_API}/predictions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          version: DEMUCS_VERSION,
          input: {
            audio: audioUrl,
            model_name: 'htdemucs_6s',
            output_format: 'mp3',
            mp3_bitrate: 192,
            clip_mode: 'rescale',
          },
        }),
      });

      if (!predRes.ok) {
        const detail = await predRes.text();
        sendJson(res, predRes.status, {
          error: `Falha ao iniciar Demucs na Replicate (${predRes.status}): ${detail.slice(0, 200)}`,
        });
        return;
      }

      const pred = (await predRes.json()) as { id: string; status: string };
      sendJson(res, 200, { id: pred.id, status: pred.status });
      return;
    }

    // 3) Poll: consulta o andamento da separação
    if (req.method === 'GET' && action === 'poll') {
      const id = reqUrl.searchParams.get('id')?.trim();
      if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) {
        sendJson(res, 400, { error: 'ID de predição inválido.' });
        return;
      }

      const pollRes = await fetch(`${REPLICATE_API}/predictions/${id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!pollRes.ok) {
        sendJson(res, pollRes.status, { error: `Erro ao consultar status (${pollRes.status}).` });
        return;
      }

      const data = (await pollRes.json()) as {
        id: string;
        status: string;
        output?: Record<string, string | null> | null;
        error?: string | null;
      };
      sendJson(res, 200, {
        id: data.id,
        status: data.status,
        output: data.output ?? null,
        error: data.error ?? null,
      });
      return;
    }

    // 4) Download: proxy seguro para baixar os MP3s de replicate.delivery sem problema de CORS
    if (req.method === 'GET' && action === 'download') {
      const target = reqUrl.searchParams.get('url') ?? '';
      if (!isAllowedStemUrl(target)) {
        sendJson(res, 400, { error: 'URL de stem não permitida.' });
        return;
      }

      const fileRes = await fetch(target);
      if (!fileRes.ok) {
        sendJson(res, fileRes.status, { error: `Falha ao baixar stem (${fileRes.status}).` });
        return;
      }

      const buf = Buffer.from(await fileRes.arrayBuffer());
      res.statusCode = 200;
      res.setHeader('Content-Type', fileRes.headers.get('content-type') ?? 'audio/mpeg');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.end(buf);
      return;
    }

    sendJson(res, 405, { error: 'Método ou ação não suportada.' });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Erro interno ao processar separação por IA.',
    });
  }
}
