import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { DeskError, ensure } from '../quality/catalog.js';
import { traceExport } from './trace.js';

const respond = (res, status, value, type = 'application/json; charset=utf-8', headers = {}) => {
  const bytes = type.startsWith('application/json') ? JSON.stringify(value) : value;
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...headers });
  res.end(bytes);
};

async function readBody(request) {
  ensure(request.headers['content-type']?.split(';')[0] === 'application/json',
    'content-type', '提交须为 JSON', 415);
  const buffers = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    ensure(size <= 32768, 'body-size', '输入超出大小限制', 413);
    buffers.push(chunk);
  }
  let result;
  try { result = JSON.parse(Buffer.concat(buffers).toString('utf8')); }
  catch { throw new DeskError(400, 'json', '请求 JSON 无效'); }
  ensure(result && typeof result === 'object' && !Array.isArray(result), 'body', '需要业务对象');
  return result;
}

function version(search, name) {
  const raw = search.get(name);
  ensure(raw && /^\d+$/.test(raw) && Number(raw) > 0 && Number(raw) <= 10000,
    'version', '请提供合法处置版本');
  return Number(raw);
}

async function api(request, url, desk, response) {
  const parts = url.pathname.split('/').slice(2).map(decodeURIComponent);
  const method = request.method;
  const [collection, id, action] = parts;
  if (method === 'GET') {
    if (collection === 'catalog' && parts.length === 1) return desk.catalog();
    if (collection === 'dashboard' && parts.length === 1) return desk.dashboard();
    if (collection === 'reports' && parts.length === 1) {
      return desk.reports(url.searchParams.get('target'), url.searchParams.get('lot'), url.searchParams.get('code'));
    }
    if (collection === 'batches') {
      if (parts.length === 2) return desk.inspection(id);
      if (parts.length === 3 && action === 'stock') return desk.inventory(id);
      if (parts.length === 3 && action === 'certificate') {
        const selected = version(url.searchParams, 'version');
        const receipt = desk.certificate(id, selected);
        if (url.searchParams.get('download') === '1') {
          respond(response, 200, receipt, 'application/json; charset=utf-8',
            { 'content-disposition': 'attachment; filename="' + id + '-v' + selected + '.json"' });
          return;
        }
        return receipt;
      }
      if (parts.length === 3 && action === 'compare') {
        return desk.compare(id, version(url.searchParams, 'before'), version(url.searchParams, 'after'));
      }
    }
    if (collection === 'trace') {
      if (parts.length === 2) return desk.trace(id);
      if (parts.length === 3 && action === 'export') {
        const report = desk.trace(id);
        respond(response, 200, traceExport(report), 'text/tab-separated-values; charset=utf-8',
          { 'content-disposition': 'attachment; filename="' + id + '.tsv"' });
        return;
      }
    }
    if (collection === 'lookup' && parts.length === 1) {
      const mode = url.searchParams.get('mode') || 'lot';
      const term = url.searchParams.get('q') ?? '';
      const batch = url.searchParams.get('batch');
      if (batch && !url.searchParams.has('baseline')) {
        return desk.lookupBaseline(mode, term, batch);
      }
      if (batch) {
        let baseline;
        try {
          baseline = JSON.parse(url.searchParams.get('baseline') ?? '');
        } catch {
          throw new DeskError(400, 'baseline', '选择基线不是有效 JSON');
        }
        ensure(baseline && baseline.mode === mode && baseline.term === term &&
          baseline.batch?.id === batch, 'baseline', '选择基线与当前查询不一致');
        return desk.lookupSelection(mode, term, baseline);
      }
      return desk.lookup(mode, term);
    }
  }
  if (method === 'POST') {
    const body = await readBody(request);
    if (collection === 'batches' && parts.length === 1) return desk.registerBatch(body);
    if (collection === 'reports' && parts.length === 1) return desk.submitReport(body);
    if (collection === 'batches' && parts.length === 3 && action === 'decision') return desk.decide(id, body);
    if (collection === 'batches' && parts.length === 3 && action === 'ship') return desk.ship(id, body);
  }
  throw new DeskError(404, 'route', '没有此办理入口');
}

const htmlEscape = text => String(text).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function shell(manifest, mode) {
  const entry = mode === 'full' ? manifest.full : manifest.default;
  const title = '童装检验与放行台';
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + title + '</title><link rel="stylesheet" href="/assets/' +
    htmlEscape(manifest.css) + '"></head><body><header class="mast"><div><p>质量与仓储 · 模拟记录</p>' +
    '<h1>' + title + '</h1></div><nav aria-label="工作台导航"><a href="?">批次总览</a></nav></header>' +
    '<main id="desk" aria-live="polite"><p>读取批次档案中…</p></main>' +
    '<footer>演示阈值与数据均为合成，不作为真实合规证明。</footer>' +
    '<script type="module" src="/assets/' + htmlEscape(entry) + '"></script></body></html>';
}

export function server(desk, directory, manifest) {
  const allowedNames = new Set(manifest.assets);
  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        const data = await api(request, url, desk, response);
        if (!response.writableEnded) respond(response, 200, data);
      } else if (request.method === 'GET' && url.pathname === '/') {
        respond(response, 200, shell(manifest, url.searchParams.get('mode')), 'text/html; charset=utf-8');
      } else if (request.method === 'GET' && url.pathname.startsWith('/assets/')) {
        const name = basename(url.pathname);
        ensure(allowedNames.has(name) && url.pathname === '/assets/' + name, 'asset', '资源不存在', 404);
        const file = await readFile(join(directory, name));
        respond(response, 200, file, name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8',
          { 'cache-control': 'public, max-age=31536000, immutable' });
      } else throw new DeskError(404, 'route', '没有此页面');
    } catch (error) {
      if (response.writableEnded) return;
      const recognized = error instanceof DeskError;
      if (!recognized && !(error instanceof URIError)) console.error(error);
      respond(response, recognized ? error.status : error instanceof URIError ? 400 : 500,
        { code: recognized ? error.code : 'request', message: recognized ? error.message : '办理未完成',
          detail: recognized ? error.detail : undefined });
    }
  });
}
