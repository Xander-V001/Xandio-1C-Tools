import test from 'node:test';
import assert from 'node:assert/strict';
import {shutdownEvidence} from './edt-lifecycle.js';
const date=s=>Date.parse('2026-12-16T'+s);
const log='!SESSION 2026-12-16 08:00:00.000\n!ENTRY com._1c.g5.v8.dt.ui 1 0 2026-12-16 08:55:36.369\n!MESSAGE 1C:EDT закрывается\n\n!ENTRY com.ditrix.edt.mcp.server 1 0 2026-12-16 08:55:38.832\n!MESSAGE EDT MCP Server plugin stopped\n';
test('shutdown must belong to this process and have completed',()=>{
 assert(shutdownEvidence(log,date('08:00:00'),date('09:00:00')));
 assert(!shutdownEvidence(log,date('08:59:00'),date('09:00:00')));
 assert(!shutdownEvidence(log,date('08:00:00'),date('08:55:40')));
 assert(!shutdownEvidence(log+'\n!SESSION 2026-12-16 08:59:00.000\n',date('08:00:00'),date('09:00:00')));
 assert(!shutdownEvidence(log.replace('1C:EDT закрывается','Other'),date('08:00:00'),date('09:00:00')));
});
