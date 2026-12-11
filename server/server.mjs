import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createPool, digest, migrate, transaction } from './db.mjs';

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const entryColumns = 'id, kind, started_at AS "startedAt", ended_at AS "endedAt", amount, source';

async function readBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 8192) throw new RequestError(413, '입력 내용이 너무 길어요.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString());
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error();
    return value;
  } catch {
    throw new RequestError(400, '입력 내용을 확인해 주세요.');
  }
}

function parseTime(value) {
  const format = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
  if (typeof value !== 'string' || !format.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new RequestError(400, '날짜와 시간을 확인해 주세요.');
  }
  const date = value.slice(0, 10);
  if (new Date(date).toISOString().slice(0, 10) !== date || value.slice(11, 13) === '24') {
    throw new RequestError(400, '날짜와 시간을 확인해 주세요.');
  }
  return new Date(value);
}

function dayBounds(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new RequestError(400, '날짜를 확인해 주세요.');
  }
  const start = new Date(`${value}T00:00:00+09:00`);
  const koreaMidnight = new Date(start.getTime() + 9 * 3600000);
  if (!Number.isFinite(+start) || koreaMidnight.toISOString().slice(0, 10) !== value) {
    throw new RequestError(400, '날짜를 확인해 주세요.');
  }
  return [start, new Date(start.getTime() + 86400000)];
}

function amountIsValid(amount) {
  return Number.isInteger(amount) && amount > 0 && amount <= 2147483647;
}

function entryValues(data) {
  const { kind, amount } = data;
  if (kind !== 'feed' && kind !== 'nap') throw new RequestError(400, '기록 종류를 확인해 주세요.');
  const started = parseTime(data.startedAt);
  if (kind === 'feed') {
    if (!amountIsValid(amount)) throw new RequestError(400, '분유량을 밀리리터 단위로 입력해 주세요.');
    return [kind, started, null, amount];
  }
  const ended = data.endedAt == null ? null : parseTime(data.endedAt);
  if (ended && ended < started) throw new RequestError(400, '낮잠 종료는 시작 이후여야 해요.');
  return [kind, started, ended, null];
}

async function voice(pool, data) {
  const { action, amount, requestId } = data;
  if (!['feed', 'nap_start', 'nap_end'].includes(action)) throw new RequestError(400, '기록 명령을 확인해 주세요.');
  if (action === 'feed' && !amountIsValid(amount)) return { reply: '분유를 몇 밀리리터 먹였어요?' };
  if (requestId != null && (typeof requestId !== 'string' || !/^[\w:.-]{1,128}$/.test(requestId))) {
    throw new RequestError(400, '요청 번호를 확인해 주세요.');
  }

  return transaction(pool, async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(31847)');
    const normalizedAmount = action === 'feed' ? amount : null;
    if (requestId) {
      const previous = (await db.query('SELECT action, amount, reply FROM voice_requests WHERE id = $1', [requestId])).rows[0];
      if (previous) {
        if (previous.action !== action || previous.amount !== normalizedAmount) {
          throw new RequestError(409, '요청 번호가 이미 사용됐어요.');
        }
        return { reply: previous.reply };
      }
    }

    let reply;
    if (action === 'feed') {
      await db.query("INSERT INTO entries VALUES ($1, 'feed', clock_timestamp(), NULL, $2, 'bixby')", [randomUUID(), amount]);
      reply = `분유 ${amount}밀리리터 기록했어요.`;
    } else if (action === 'nap_start') {
      const open = await db.query("SELECT 1 FROM entries WHERE kind = 'nap' AND ended_at IS NULL");
      if (open.rowCount) {
        reply = '이미 낮잠을 기록 중이에요.';
      } else {
        await db.query("INSERT INTO entries VALUES ($1, 'nap', clock_timestamp(), NULL, NULL, 'bixby')", [randomUUID()]);
        reply = '낮잠 시작을 기록했어요.';
      }
    } else {
      const ended = await db.query(`
        UPDATE entries SET ended_at = statement_timestamp()
        WHERE kind = 'nap' AND ended_at IS NULL AND started_at <= statement_timestamp()
        RETURNING floor(extract(epoch FROM ended_at - started_at) / 60)::integer AS minutes
      `);
      const minutes = ended.rows[0]?.minutes;
      reply = minutes === undefined ? '종료할 낮잠 기록이 없어요.' : minutes === 0
        ? '낮잠 종료를 기록했어요. 1분 미만 잤어요.'
        : `낮잠 종료를 기록했어요. ${Math.floor(minutes / 60) > 0 ? `${Math.floor(minutes / 60)}시간 ` : ''}${minutes % 60}분 잤어요.`;
    }

    if (requestId) {
      await db.query('INSERT INTO voice_requests (id, action, amount, reply) VALUES ($1, $2, $3, $4)',
        [requestId, action, normalizedAmount, reply]);
    }
    return { reply };
  });
}

async function timeline(pool, day) {
  const [start, end] = dayBounds(day);
  const { rows } = await pool.query(`
    SELECT ${entryColumns} FROM entries
    WHERE started_at < $2 AND (started_at >= $1 OR (kind = 'nap' AND (ended_at IS NULL OR ended_at > $1)))
    ORDER BY started_at DESC, id
  `, [start, end]);
  let napMs = 0;
  let feedMl = 0;
  for (const entry of rows) {
    if (entry.kind === 'feed') feedMl += entry.amount;
    if (entry.kind === 'nap' && entry.endedAt) {
      napMs += Math.min(+end, +entry.endedAt) - Math.max(+start, +entry.startedAt);
    }
  }
  return { date: day, feedMl, napMinutes: Math.floor(napMs / 60000), entries: rows };
}

async function save(pool, data, id) {
  const values = entryValues(data);
  try {
    return await transaction(pool, async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(31847)');
      const result = id
        ? await db.query(`UPDATE entries SET kind=$1, started_at=$2, ended_at=$3, amount=$4
            WHERE id=$5 RETURNING ${entryColumns}`, [...values, id])
        : await db.query(`INSERT INTO entries (kind, started_at, ended_at, amount, id, source)
            VALUES ($1,$2,$3,$4,$5,'app') RETURNING ${entryColumns}`, [...values, randomUUID()]);
      if (!result.rowCount) throw new RequestError(404, '기록을 찾을 수 없어요.');
      return result.rows[0];
    });
  } catch (error) {
    if (error.constraint === 'one_open_nap') throw new RequestError(409, '이미 낮잠을 기록 중이에요.');
    throw error;
  }
}

export function createApp(pool, voiceKey) {
  if (typeof voiceKey !== 'string' || voiceKey.length < 32) throw new Error('VOICE_API_KEY must have at least 32 characters');
  const voiceHash = Buffer.from(digest(voiceKey));

  return createServer(async (request, response) => {
    function send(status, body) {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(body));
    }

    try {
      const url = new URL(request.url, 'http://localhost');
      const { pathname } = url;
      const method = request.method;
      const auth = request.headers.authorization?.match(/^Bearer ([^\s]+)$/i)?.[1];
      if (method === 'GET' && pathname === '/health') {
        await pool.query('SELECT 1');
        return send(200, { ok: true });
      }
      if (method === 'POST' && pathname === '/v1/pair') {
        const { code } = await readBody(request);
        if (typeof code !== 'string' || !/^[\da-f]{20}$/i.test(code)) {
          throw new RequestError(401, '연결 코드가 올바르지 않거나 만료됐어요.');
        }
        const token = await transaction(pool, async (db) => {
          const used = await db.query('DELETE FROM pairing_codes WHERE hash=$1 AND expires>now()', [digest(code.toLowerCase())]);
          if (!used.rowCount) throw new RequestError(401, '연결 코드가 올바르지 않거나 만료됐어요.');
          const token = randomBytes(32).toString('hex');
          await db.query('INSERT INTO devices (hash) VALUES ($1)', [digest(token)]);
          return token;
        });
        return send(200, { token });
      }
      if (method === 'POST' && pathname === '/v1/voice') {
        if (!auth || !timingSafeEqual(Buffer.from(digest(auth)), voiceHash)) throw new RequestError(401, '캡슐 인증에 실패했어요.');
        return send(200, await voice(pool, await readBody(request)));
      }

      const device = auth && await pool.query('SELECT 1 FROM devices WHERE hash=$1', [digest(auth)]);
      if (!device?.rowCount) throw new RequestError(401, '기기를 다시 연결해 주세요.');
      if (method === 'POST' && pathname === '/v1/disconnect') {
        await pool.query('DELETE FROM devices WHERE hash=$1', [digest(auth)]);
        return send(200, { disconnected: true });
      }
      if (method === 'GET' && pathname === '/v1/timeline') return send(200, await timeline(pool, url.searchParams.get('date')));
      if (method === 'POST' && pathname === '/v1/entries') return send(201, await save(pool, await readBody(request)));
      const id = pathname.match(/^\/v1\/entries\/([^/]+)$/)?.[1];
      if (id && uuid.test(id)) {
        if (method === 'PUT') return send(200, await save(pool, await readBody(request), id));
        if (method === 'DELETE') {
          const result = await pool.query('DELETE FROM entries WHERE id=$1', [id]);
          if (!result.rowCount) throw new RequestError(404, '기록을 찾을 수 없어요.');
          return send(200, { deleted: true });
        }
      }
      throw new RequestError(404, '요청한 주소를 찾을 수 없어요.');
    } catch (error) {
      if (!(error instanceof RequestError)) console.error('Request failed:', error.code || error.name);
      if (!response.headersSent) {
        send(error.status || 500, { error: error.status ? error.message : '저장 상태를 확인할 수 없어요. 일지를 확인해 주세요.' });
      }
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pool = createPool();
  await migrate(pool);
  const app = createApp(pool, process.env.VOICE_API_KEY);
  app.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('Sobok API is ready'));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.close(() => pool.end()));
}
