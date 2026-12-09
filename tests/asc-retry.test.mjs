// App Store Connect: un errore temporaneo di Apple (500/429) su una lettura si riprova, invece di far fallire
// il "Controllo completo Sahbi" (successo l'8/12: 500 di Apple prima ancora di controllare il sito).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const iosCi = join(dirname(fileURLToPath(import.meta.url)), '..', 'ios-ci');
const p8 = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const py = `
import sys, json
sys.path.insert(0, ${JSON.stringify(iosCi)})
import requests, asc
asc.RETRY_WAIT = (0, 0)
seq = [int(x) for x in sys.argv[1].split(',')]
calls = []
class R:
    def __init__(s, c): s.status_code = c; s.text = '{"data": []}' if c < 400 else 'err'
    def json(s): return json.loads(s.text)
    def raise_for_status(s): raise requests.exceptions.HTTPError(str(s.status_code))
def fake(m, url, **kw):
    calls.append(m); return R(seq[len(calls) - 1])
asc.requests.request = fake
try:
    asc.call(sys.argv[2], '/apps'); res = 'ok'
except requests.exceptions.HTTPError: res = 'fail'
print(json.dumps({'res': res, 'n': len(calls)}))
`;
const run = (seq, m = 'GET') => {
  const r = spawnSync('python3', ['-I', '-c', py, seq, m], { encoding: 'utf8', env: { ...process.env, ASC_KEY_ID: 'K', ASC_ISSUER_ID: 'I', ASC_KEY_P8: p8 } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};

assert.deepEqual(run('500,200'), { res: 'ok', n: 2 }, '500 poi ok → riuscito');
assert.deepEqual(run('429,503,200'), { res: 'ok', n: 3 }, 'due errori temporanei poi ok');
assert.deepEqual(run('500,500,500'), { res: 'fail', n: 3 }, 'dopo 3 tentativi si arrende');
assert.deepEqual(run('404'), { res: 'fail', n: 1 }, '404 non si riprova');
assert.deepEqual(run('500', 'POST'), { res: 'fail', n: 1 }, 'le scritture non si ripetono');
console.log('asc-retry ok');
