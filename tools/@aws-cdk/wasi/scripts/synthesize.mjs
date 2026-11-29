import { synthesize } from '../src/synth.mjs';

const result = await synthesize();
process.stdout.write(`${JSON.stringify(result, undefined, 2)}\n`);
