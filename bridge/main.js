import {createServer} from './bridge.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
await createServer().connect(new StdioServerTransport());
